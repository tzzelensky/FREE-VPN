import { resolveMiniAppUrl } from "./telegram/miniAppUrl.js";
import { resolveDataPath } from "./runtimePaths.js";
import path from "node:path";
import {
  defaultPanelSettings,
  normalizeDecoyShop,
  normalizeGeminiHttpsProxy,
  normalizeWhitelistOffer,
  normalizePanelLanguage,
  normalizePanelWebAppAccent,
  PANEL_SECTION_META,
  type PanelSectionKey,
  type PanelSettings,
} from "./panelSettingsTypes.js";
import { entryOrderFromServerOrder, parseVpnEntryKey } from "./vpnDisplayOrder.js";
import { normalizeTelegramButtonColors } from "./telegram/inlineButtonStyles.js";
import { SplitStore } from "./splitStore.js";
import { encryptSecret, decryptSecret } from "./crypto.js";

const dataFile = resolveDataPath();
const settingsPath = process.env.PANEL_SETTINGS_PATH ?? path.join(path.dirname(dataFile), "panel_settings.json");
const secretsPath = process.env.PANEL_SECRETS_PATH ?? path.join(path.dirname(dataFile), "panel_secrets.json");

type PanelSecrets = {
  botToken?: string;
  geminiApiKey?: string;
  usersDayminusApiKey?: string;
  deepseekApiKey?: string;
  happWhitelistCryptLine?: string;
};

let cached: PanelSettings | null = null;
let cachedSecrets: PanelSecrets | null = null;

const secretsSplit = new SplitStore<PanelSecrets>({
  doc: "panel_secrets",
  filePath: () => secretsPath,
  parse: (raw) => ({ ...(raw ?? {}) }) as PanelSecrets,
});

const PANEL_SECRET_PREFIX = "enc:";

function encryptPanelSecret(v: string | undefined): string | undefined {
  if (v === undefined) return undefined;
  const s = String(v);
  if (!s) return "";
  if (s.startsWith(PANEL_SECRET_PREFIX)) return s;
  try {
    return PANEL_SECRET_PREFIX + encryptSecret(s);
  } catch {
    return s;
  }
}

function decryptPanelSecret(v: string | undefined): string | undefined {
  if (v === undefined) return undefined;
  const s = String(v);
  if (!s) return "";
  if (!s.startsWith(PANEL_SECRET_PREFIX)) return s;
  try {
    return decryptSecret(s.slice(PANEL_SECRET_PREFIX.length));
  } catch {
    return "";
  }
}

function readSecretsFile(): PanelSecrets {
  const raw = secretsSplit.read();
  return {
    ...(raw.botToken !== undefined ? { botToken: decryptPanelSecret(raw.botToken) } : {}),
    ...(raw.geminiApiKey !== undefined ? { geminiApiKey: decryptPanelSecret(raw.geminiApiKey) } : {}),
    ...(raw.usersDayminusApiKey !== undefined ? { usersDayminusApiKey: decryptPanelSecret(raw.usersDayminusApiKey) } : {}),
    ...(raw.deepseekApiKey !== undefined ? { deepseekApiKey: decryptPanelSecret(raw.deepseekApiKey) } : {}),
    ...(raw.happWhitelistCryptLine !== undefined
      ? { happWhitelistCryptLine: decryptPanelSecret(raw.happWhitelistCryptLine) }
      : {}),
  };
}

function writeSecretsFile(secrets: PanelSecrets): void {
  const enc: PanelSecrets = {
    ...(secrets.botToken !== undefined ? { botToken: encryptPanelSecret(secrets.botToken) } : {}),
    ...(secrets.geminiApiKey !== undefined ? { geminiApiKey: encryptPanelSecret(secrets.geminiApiKey) } : {}),
    ...(secrets.usersDayminusApiKey !== undefined ? { usersDayminusApiKey: encryptPanelSecret(secrets.usersDayminusApiKey) } : {}),
    ...(secrets.deepseekApiKey !== undefined ? { deepseekApiKey: encryptPanelSecret(secrets.deepseekApiKey) } : {}),
    ...(secrets.happWhitelistCryptLine !== undefined
      ? { happWhitelistCryptLine: encryptPanelSecret(secrets.happWhitelistCryptLine) }
      : {}),
  };
  secretsSplit.write(enc);
  cachedSecrets = secrets;
}

function mergeSettings(raw: Partial<PanelSettings> | null): PanelSettings {
  const base = defaultPanelSettings();
  if (!raw) return base;
  const rawBanner = raw.panel?.subscriptionBanner;
  const rawSections = { ...(raw.sections as Record<string, boolean> | undefined) };
  if (rawSections) {
    if (!("webapp" in rawSections)) {
      const legacyOn =
        rawSections.roulette_game !== false ||
        rawSections.daily_gift !== false ||
        rawSections.webapp_banners !== false;
      rawSections.webapp = legacyOn;
    }
    delete rawSections.roulette_game;
    delete rawSections.daily_gift;
    delete rawSections.webapp_banners;
  }
  return {
    panel: {
      ...base.panel,
      ...(raw.panel ?? {}),
      subscriptionBanner: {
        ...base.panel.subscriptionBanner,
        ...(rawBanner ?? {}),
      },
      whitelistOffer: normalizeWhitelistOffer((raw.panel as { whitelistOffer?: unknown } | undefined)?.whitelistOffer),
      decoyShop: normalizeDecoyShop((raw.panel as { decoyShop?: unknown } | undefined)?.decoyShop ?? base.panel.decoyShop),
    },
    ui: {
      theme: (raw.ui?.theme as PanelSettings["ui"]["theme"]) ?? base.ui.theme,
      language:
        raw.ui?.language !== undefined
          ? normalizePanelLanguage(raw.ui.language)
          : (base.ui.language ?? "ru"),
      accentColor: raw.ui?.accentColor ?? base.ui.accentColor,
      showHints: raw.ui?.showHints !== undefined ? raw.ui.showHints === true : base.ui.showHints,
      timezone: String(raw.ui?.timezone ?? base.ui.timezone),
      webAppPreviewEnabled:
        raw.ui?.webAppPreviewEnabled !== undefined
          ? raw.ui.webAppPreviewEnabled !== false
          : base.ui.webAppPreviewEnabled,
      webAppDesktopFullscreen:
        raw.ui?.webAppDesktopFullscreen !== undefined
          ? raw.ui.webAppDesktopFullscreen === true
          : base.ui.webAppDesktopFullscreen,
      webAppDesktopLayout:
        raw.ui?.webAppDesktopLayout === 1 ||
        raw.ui?.webAppDesktopLayout === 2 ||
        raw.ui?.webAppDesktopLayout === 3 ||
        raw.ui?.webAppDesktopLayout === 4
          ? raw.ui.webAppDesktopLayout
          : (base.ui.webAppDesktopLayout ?? 1),
      webAppNewDesign: true,
      webAppAccent:
        raw.ui?.webAppAccent !== undefined
          ? normalizePanelWebAppAccent(raw.ui.webAppAccent)
          : base.ui.webAppAccent,
      webAppNewYearTheme:
        raw.ui?.webAppNewYearTheme !== undefined
          ? raw.ui.webAppNewYearTheme === true
          : base.ui.webAppNewYearTheme,
      showUserTraffic:
        raw.ui?.showUserTraffic !== undefined ? raw.ui.showUserTraffic !== false : base.ui.showUserTraffic,
      showOnlineStatus:
        raw.ui?.showOnlineStatus !== undefined ? raw.ui.showOnlineStatus !== false : (base.ui.showOnlineStatus ?? true),
      advancedProtocolSettings:
        raw.ui?.advancedProtocolSettings !== undefined
          ? raw.ui.advancedProtocolSettings === true
          : (raw as { admin?: { advancedProtocolSettings?: boolean } })?.admin?.advancedProtocolSettings !== undefined
            ? (raw as { admin?: { advancedProtocolSettings?: boolean } }).admin?.advancedProtocolSettings === true
            : base.ui.advancedProtocolSettings,
    },
    admin: {
      advancedProtocolSettings:
        raw.ui?.advancedProtocolSettings !== undefined
          ? raw.ui.advancedProtocolSettings === true
          : (raw as { admin?: { advancedProtocolSettings?: boolean } })?.admin?.advancedProtocolSettings !== undefined
            ? (raw as { admin?: { advancedProtocolSettings?: boolean } }).admin?.advancedProtocolSettings === true
            : base.ui.advancedProtocolSettings,
    },
    sections: { ...base.sections, ...(rawSections as PanelSettings["sections"]) },
    telegram: {
      adminIds: Array.isArray(raw.telegram?.adminIds) ? raw.telegram!.adminIds : base.telegram.adminIds,
      login2faEnabled:
        raw.telegram?.login2faEnabled !== undefined
          ? raw.telegram.login2faEnabled === true
          : base.telegram.login2faEnabled,
      webAppAdminPanelEnabled:
        raw.telegram?.webAppAdminPanelEnabled !== undefined
          ? raw.telegram.webAppAdminPanelEnabled !== false
          : base.telegram.webAppAdminPanelEnabled,
      buttonColors: normalizeTelegramButtonColors(raw.telegram?.buttonColors ?? base.telegram.buttonColors),
      aiAssistantEnabled:
        raw.telegram?.aiAssistantEnabled === undefined
          ? base.telegram.aiAssistantEnabled
          : raw.telegram.aiAssistantEnabled === true,
      geminiModel: (() => {
        const m = String(raw.telegram?.geminiModel ?? base.telegram.geminiModel ?? "").trim();
        return m || base.telegram.geminiModel || "gemini-3.5-flash-lite";
      })(),
      geminiHttpsProxy: normalizeGeminiHttpsProxy(
        (raw.telegram as { geminiHttpsProxy?: unknown } | undefined)?.geminiHttpsProxy ?? base.telegram.geminiHttpsProxy,
      ),
      geminiSshHost: String(
        (raw.telegram as { geminiSshHost?: unknown } | undefined)?.geminiSshHost ?? base.telegram.geminiSshHost ?? "",
      )
        .trim()
        .slice(0, 253),
    },
    security: {
      rknCheckEnabled: raw.security?.rknCheckEnabled ?? base.security.rknCheckEnabled,
      maskSecrets:
        raw.security?.maskSecrets !== undefined ? raw.security.maskSecrets === true : base.security.maskSecrets,
      confirmDangerousActions:
        raw.security?.confirmDangerousActions !== undefined
          ? raw.security.confirmDangerousActions === true
          : base.security.confirmDangerousActions,
      autoLogoutMinutes:
        raw.security?.autoLogoutMinutes !== undefined
          ? raw.security.autoLogoutMinutes
          : base.security.autoLogoutMinutes,
      manualTrafficAdjust:
        raw.security?.manualTrafficAdjust !== undefined
          ? raw.security.manualTrafficAdjust === true
          : base.security.manualTrafficAdjust,
      trafficFillEnabled:
        raw.security?.trafficFillEnabled !== undefined
          ? raw.security.trafficFillEnabled === true
          : base.security.trafficFillEnabled,
      trafficFillDailyGb:
        typeof raw.security?.trafficFillDailyGb === "number" && !Number.isNaN(raw.security.trafficFillDailyGb) && raw.security.trafficFillDailyGb > 0
          ? Number(raw.security.trafficFillDailyGb)
          : (base.security.trafficFillDailyGb ?? 2.5),
      panelAccessPath: String(raw.security?.panelAccessPath ?? base.security.panelAccessPath ?? ""),
      panelDisabled:
        raw.security?.panelDisabled !== undefined
          ? raw.security.panelDisabled === true
          : base.security.panelDisabled,
    },
    vpnDisplay: normalizeVpnDisplay(raw.vpnDisplay, base.vpnDisplay),
    aiAgents: {
      deepseekModel:
        String(raw.aiAgents?.deepseekModel ?? base.aiAgents?.deepseekModel ?? "deepseek-chat").trim() ||
        "deepseek-chat",
      deepseekBaseUrl:
        String(raw.aiAgents?.deepseekBaseUrl ?? base.aiAgents?.deepseekBaseUrl ?? "https://api.deepseek.com").trim() ||
        "https://api.deepseek.com",
      deepseekPrompt:
        String(raw.aiAgents?.deepseekPrompt ?? base.aiAgents?.deepseekPrompt ?? "").trim() ||
        (base.aiAgents?.deepseekPrompt ?? ""),
    },
    updatedAt: raw.updatedAt ?? base.updatedAt,
  };
}

function normalizeVpnDisplay(
  raw: PanelSettings["vpnDisplay"] | undefined,
  base: PanelSettings["vpnDisplay"],
): PanelSettings["vpnDisplay"] {
  const serverOrder = Array.isArray(raw?.serverOrder)
    ? raw!.serverOrder.map((x) => Math.floor(Number(x))).filter((n) => Number.isFinite(n) && n > 0)
    : [...base.serverOrder];
  let entryOrder: string[] = [];
  if (Array.isArray(raw?.entryOrder) && raw!.entryOrder.length > 0) {
    const seen = new Set<string>();
    for (const item of raw!.entryOrder) {
      const p = parseVpnEntryKey(item);
      if (!p || seen.has(p.key)) continue;
      seen.add(p.key);
      entryOrder.push(p.key);
    }
  } else if (serverOrder.length > 0) {
    entryOrder = entryOrderFromServerOrder(serverOrder);
  } else {
    entryOrder = [...base.entryOrder];
  }
  return { serverOrder, entryOrder };
}

const split = new SplitStore<PanelSettings>({
  doc: "panel_settings",
  filePath: () => settingsPath,
  parse: (raw) => mergeSettings(raw as Partial<PanelSettings> | null),
});

function readSettingsFile(): PanelSettings {
  return split.read();
}

function writeSettingsFile(settings: PanelSettings): void {
  split.write(settings);
  cached = settings;
}

export function initPanelSettings(): void {
  cached = readSettingsFile();
  cachedSecrets = readSecretsFile();
  console.log("[panel-settings] loaded:", settingsPath);
}

export function resetPanelSettingsCacheForTests(): void {
  cached = null;
  cachedSecrets = null;
}

export function getPanelSettings(): PanelSettings {
  if (!cached) cached = readSettingsFile();
  return cached;
}

/** Перечитать panel_settings.json с диска (актуально для WebApp feature flags). */
export function refreshPanelSettingsCache(): PanelSettings {
  cached = readSettingsFile();
  return cached;
}

export function savePanelSettings(next: PanelSettings): PanelSettings {
  const merged = mergeSettings(next);
  const out: PanelSettings = {
    ...merged,
    vpnDisplay: normalizeVpnDisplay(next.vpnDisplay, merged.vpnDisplay),
    updatedAt: Date.now(),
  };
  writeSettingsFile(out);
  return out;
}

export function resetPanelSettings(): PanelSettings {
  const out = defaultPanelSettings();
  writeSettingsFile(out);
  return out;
}

export function getPanelBotToken(): string {
  const secrets = cachedSecrets ?? readSecretsFile();
  const fromStore = String(secrets.botToken ?? "").trim();
  if (fromStore) return fromStore;
  return (process.env.TELEGRAM_BOT_TOKEN ?? "").trim();
}

const botTokenListeners = new Set<() => void>();

export function onPanelBotTokenChanged(listener: () => void): () => void {
  botTokenListeners.add(listener);
  return () => { botTokenListeners.delete(listener); };
}

export function setPanelBotToken(token: string | null): void {
  const previous = getPanelBotToken();
  const secrets = { ...(cachedSecrets ?? readSecretsFile()) };
  const t = String(token ?? "").trim();
  if (t) secrets.botToken = t;
  else delete secrets.botToken;
  writeSecretsFile(secrets);
  if (previous !== getPanelBotToken()) {
    for (const listener of botTokenListeners) listener();
  }
}

export function getPanelGeminiApiKey(): string {
  const secrets = cachedSecrets ?? readSecretsFile();
  const fromStore = String(secrets.geminiApiKey ?? "").trim();
  if (fromStore) return fromStore;
  return (process.env.GEMINI_API_KEY ?? "").trim();
}

export function setPanelGeminiApiKey(key: string | null): void {
  const secrets = { ...(cachedSecrets ?? readSecretsFile()) };
  const t = String(key ?? "").trim();
  if (t) secrets.geminiApiKey = t;
  else delete secrets.geminiApiKey;
  writeSecretsFile(secrets);
}

export function getPanelUsersDayminusApiKey(): string {
  const secrets = cachedSecrets ?? readSecretsFile();
  return String(secrets.usersDayminusApiKey ?? "").trim();
}

export function setPanelUsersDayminusApiKey(key: string | null): void {
  const secrets = { ...(cachedSecrets ?? readSecretsFile()) };
  const t = String(key ?? "").trim();
  if (t) secrets.usersDayminusApiKey = t;
  else delete secrets.usersDayminusApiKey;
  writeSecretsFile(secrets);
}

export function getPanelUsersDayminusApiKeyMasked(): { configured: boolean; masked: string } {
  const key = getPanelUsersDayminusApiKey();
  if (!key) return { configured: false, masked: "" };
  return { configured: true, masked: maskSecret(key, 4) };
}

export function maskSecret(value: string, visibleTail = 4): string {
  const v = String(value ?? "").trim();
  if (!v) return "";
  const colon = v.indexOf(":");
  if (colon > 0 && colon < v.length - 1) {
    const prefix = v.slice(0, colon + 1);
    const secret = v.slice(colon + 1);
    if (secret.length <= visibleTail + 2) return `${prefix}••••••••`;
    const hiddenLen = Math.min(10, Math.max(4, secret.length - visibleTail));
    return `${prefix}${"•".repeat(hiddenLen)}${secret.slice(-visibleTail)}`;
  }
  if (v.length <= visibleTail + 2) return "••••••••";
  return `${"•".repeat(Math.min(12, v.length - visibleTail))}${v.slice(-visibleTail)}`;
}

export function getPanelBotTokenMasked(): { configured: boolean; masked: string } {
  const token = getPanelBotToken();
  if (!token) return { configured: false, masked: "" };
  return { configured: true, masked: maskSecret(token, 4) };
}

export function getPanelGeminiApiKeyMasked(): { configured: boolean; masked: string } {
  const key = getPanelGeminiApiKey();
  if (!key) return { configured: false, masked: "" };
  return { configured: true, masked: maskSecret(key, 4) };
}

export function getPanelDeepseekApiKey(): string {
  const secrets = cachedSecrets ?? readSecretsFile();
  const fromStore = String(secrets.deepseekApiKey ?? "").trim();
  if (fromStore) return fromStore;
  return (process.env.DEEPSEEK_API_KEY ?? "").trim();
}

export function setPanelDeepseekApiKey(key: string | null): void {
  const secrets = { ...(cachedSecrets ?? readSecretsFile()) };
  const t = String(key ?? "").trim();
  if (t) secrets.deepseekApiKey = t;
  else delete secrets.deepseekApiKey;
  writeSecretsFile(secrets);
}

export function getPanelDeepseekApiKeyMasked(): { configured: boolean; masked: string } {
  const key = getPanelDeepseekApiKey();
  if (!key) return { configured: false, masked: "" };
  return { configured: true, masked: maskSecret(key, 4) };
}

export function getPanelHappWhitelistLine(): string {
  const secrets = cachedSecrets ?? readSecretsFile();
  const fromStore = String(secrets.happWhitelistCryptLine ?? "").trim();
  if (fromStore) return fromStore;
  return String(process.env.HAPP_WHITELIST_CRYPT_LINE ?? "").trim();
}

export function setPanelHappWhitelistLine(line: string | null): void {
  const secrets = { ...(cachedSecrets ?? readSecretsFile()) };
  const t = String(line ?? "").trim();
  if (t) secrets.happWhitelistCryptLine = t;
  else delete secrets.happWhitelistCryptLine;
  writeSecretsFile(secrets);
}

export function getPanelHappWhitelistLineMasked(): { configured: boolean; masked: string } {
  const line = getPanelHappWhitelistLine();
  if (!line) return { configured: false, masked: "" };
  return { configured: true, masked: maskSecret(line, 6) };
}

export function getEffectiveTelegramAdminIds(settings?: PanelSettings): number[] {
  const s = settings ?? getPanelSettings();
  const fromPanel = s.telegram.adminIds.filter((n) => Number.isFinite(n) && n > 0);
  if (fromPanel.length > 0) return fromPanel;
  const raw = process.env.TELEGRAM_ADMIN_IDS ?? process.env.TELEGRAM_ADMIN_ID ?? "";
  return raw
    .split(/[,;\s]+/)
    .map((x) => Number(x.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
}

export function validateSections(sections: Record<PanelSectionKey, boolean>): void {
  const visible = PANEL_SECTION_META.filter((m) => sections[m.key] !== false);
  if (visible.length < 1) throw new Error("at_least_one_section");
}

export function exportSettingsForClient(settings: PanelSettings) {
  const tokenInfo = getPanelBotTokenMasked();
  const geminiInfo = getPanelGeminiApiKeyMasked();
  const deepseekInfo = getPanelDeepseekApiKeyMasked();
  const dayminusInfo = getPanelUsersDayminusApiKeyMasked();
  const happWhitelistInfo = getPanelHappWhitelistLineMasked();
  return {
    settings,
    meta: { sections: PANEL_SECTION_META },
    telegram: {
      webAppUrl: resolveMiniAppUrl(),
      botTokenConfigured: tokenInfo.configured,
      botTokenMasked: tokenInfo.masked,
      geminiApiKeyConfigured: geminiInfo.configured,
      geminiApiKeyMasked: geminiInfo.masked,
      adminIds: getEffectiveTelegramAdminIds(settings),
    },
    deepseek: {
      apiKeyConfigured: deepseekInfo.configured,
      apiKeyMasked: deepseekInfo.masked,
    },
    usersDayminusApiKeyConfigured: dayminusInfo.configured,
    usersDayminusApiKeyMasked: dayminusInfo.masked,
    happWhitelistCryptLineConfigured: happWhitelistInfo.configured,
    happWhitelistCryptLineMasked: happWhitelistInfo.masked,
    avatarUrl: settings.panel.avatarPath
      ? `/api/settings/avatar?v=${settings.updatedAt}`
      : null,
  };
}

export function settingsForExport(settings: PanelSettings) {
  const tokenInfo = getPanelBotTokenMasked();
  return {
    ...settings,
    telegram: {
      ...settings.telegram,
      botTokenConfigured: tokenInfo.configured,
      botTokenMasked: tokenInfo.masked,
    },
  };
}

