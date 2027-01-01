import { Router } from "express";
import { randomInt } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { requireAuth } from "../middleware/requireAuth.js";
import { parseDataUrl } from "../lib/dataUrl.js";
import { createRateLimiter } from "../rateLimiter.js";
import { deleteTelegramMessage, sendTelegramHtml } from "../telegram/api.js";
import { normalizePanelAccessPath, validatePanelAccessPath } from "../panelAccessPath.js";
import {
  deletePanelAvatarFiles,
  readPanelAvatar,
  savePanelAvatar,
  deletePanelMenuImageFiles,
} from "../panelSettingsFiles.js";
import {
  defaultPanelSettings,
  normalizeDecoyShop,
  normalizeWhitelistOffer,
  normalizePanelLanguage,
  normalizePanelWebAppAccent,
  normalizeVpnServerOrder,
  parseGeminiHttpsProxy,
  type PanelSettings,
} from "../panelSettingsTypes.js";
import {
  exportSettingsForClient,
  getPanelBotToken,
  getPanelGeminiApiKey,
  getPanelDeepseekApiKey,
  getPanelSettings,
  getPanelBotTokenMasked,
  getEffectiveTelegramAdminIds,
  resetPanelSettings,
  savePanelSettings,
  setPanelBotToken,
  setPanelGeminiApiKey,
  setPanelDeepseekApiKey,
  setPanelHappWhitelistLine,
  setPanelUsersDayminusApiKey,
  settingsForExport,
  validateSections,
} from "../panelSettings.js";
import { testDeepseekConnection } from "../deepseekAi.js";
import { listDeployedServers } from "../db.js";
import {
  applyVpnDisplayOrderToAllUsers,
  normalizeGlobalVpnDisplayEntryOrder,
} from "../vpnDisplayCatalog.js";
import { entryOrderFromServerOrder, vlessIdsFromEntryOrder } from "../vpnDisplayOrder.js";
import { clearAiLogs, listAiLogs } from "../aiLogStore.js";
import { getTelegramBotToken, telegramApiBase } from "../telegram/env.js";
import { clearCachedBotUsername, setCachedBotUsername } from "../telegram/api.js";
import { normalizeTelegramButtonColors } from "../telegram/inlineButtonStyles.js";

const router = Router();
router.use(requireAuth);

const startTime = Date.now();

function logSettingsAction(msg: string): void {
  console.log(`[panel-settings] ${msg}`);
}

router.get("/", (_req, res) => {
  res.json(exportSettingsForClient(getPanelSettings()));
});

router.get("/avatar", (_req, res) => {
  const s = getPanelSettings();
  if (!s.panel.avatarPath) {
    res.status(404).end();
    return;
  }
  const file = readPanelAvatar(s.panel.avatarPath);
  if (!file) {
    savePanelSettings({ ...s, panel: { ...s.panel, avatarPath: null } });
    res.status(404).end();
    return;
  }
  res.setHeader("Content-Type", file.mime);
  res.setHeader("Cache-Control", "private, no-cache");
  res.send(file.bytes);
});

router.get("/telegram-bot-token", (_req, res) => {
  const token = getPanelBotToken();
  if (!token) {
    res.status(404).json({ error: "token_not_configured" });
    return;
  }
  res.json({ botToken: token });
});

router.get("/gemini-api-key", (_req, res) => {
  const geminiApiKey = getPanelGeminiApiKey();
  if (!geminiApiKey) {
    res.status(404).json({ error: "gemini_api_key_not_configured" });
    return;
  }
  res.json({ geminiApiKey });
});

router.get("/deepseek-api-key", (_req, res) => {
  const deepseekApiKey = getPanelDeepseekApiKey();
  if (!deepseekApiKey) {
    res.status(404).json({ error: "deepseek_api_key_not_configured" });
    return;
  }
  res.json({ deepseekApiKey });
});

router.post("/test-deepseek", async (req, res) => {
  const body = (req.body ?? {}) as { apiKey?: string; model?: string; baseUrl?: string };
  const providedKey = String(body.apiKey ?? "").trim();
  const providedBase = String(body.baseUrl ?? "").trim().replace(/\/+$/, "");
  const savedBase = String(getPanelSettings().aiAgents?.deepseekBaseUrl ?? "https://api.deepseek.com").trim().replace(/\/+$/, "");
  const isCustomBase = Boolean(providedBase && providedBase !== savedBase && providedBase !== "https://api.deepseek.com");
  if (isCustomBase && !providedKey) {
    res.status(400).json({ ok: false, error: "При указании стороннего Base URL необходимо явно передать API-ключ" });
    return;
  }
  const key = providedKey || getPanelDeepseekApiKey();
  if (!key) {
    res.status(400).json({ ok: false, error: "API-ключ DeepSeek не указан" });
    return;
  }
  const result = await testDeepseekConnection(key, body.model, body.baseUrl);
  if (!result.ok) {
    res.status(400).json(result);
    return;
  }
  res.json(result);
});

router.get("/ai-logs", (req, res) => {
  const limit = Math.min(400, Math.max(1, Math.floor(Number(req.query.limit) || 200)));
  res.json({ entries: listAiLogs(limit) });
});

router.delete("/ai-logs", (_req, res) => {
  const cleared = clearAiLogs();
  logSettingsAction(`AI chat logs cleared (${cleared})`);
  res.json({ ok: true, cleared });
});

router.get("/export", (_req, res) => {
  const payload = settingsForExport(getPanelSettings());
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="panel-settings.json"');
  res.send(JSON.stringify(payload, null, 2));
});

router.get("/system", (_req, res) => {
  const s = getPanelSettings();
  const tokenInfo = getPanelBotTokenMasked();
  const appRoot = (() => {
    const fromEnv = (process.env.APP_ROOT ?? "").trim();
    if (fromEnv) return fromEnv;
    const cwd = process.cwd();
    const parent = path.dirname(cwd);
    return parent;
  })();
  let panelVersion = process.env.npm_package_version ?? "1.0.0";
  try {
    const text = fs.readFileSync(path.join(appRoot, "frontend", "src", "panelVersion.ts"), "utf8");
    const major = /PANEL_VERSION_MAJOR\s*=\s*(\d+)/.exec(text)?.[1];
    const minor = /PANEL_VERSION_MINOR\s*=\s*(\d+)/.exec(text)?.[1];
    if (major && minor) panelVersion = `${major}.${String(Number(minor)).padStart(2, "0")}`;
  } catch {
    /* keep npm version */
  }
  res.json({
    panelVersion,
    nodeVersion: process.version,
    environment: process.env.NODE_ENV === "production" ? "production" : "development",
    uptimeSec: Math.floor((Date.now() - startTime) / 1000),
    hostname: os.hostname(),
    settingsUpdatedAt: s.updatedAt,
    dataPath: process.env.DATA_PATH ?? "(default)",
    telegramBotConfigured: tokenInfo.configured,
    telegramBotMasked: tokenInfo.masked,
    adminIdsCount: getEffectiveTelegramAdminIds(s).length,
  });
});

router.patch("/", (req, res) => {
  const raw = (req.body ?? {}) as Record<string, unknown>;
  const body = {
    settings: ((raw.settings && typeof raw.settings === "object" ? raw.settings : raw) ?? {}) as Partial<PanelSettings>,
    botToken: raw.botToken,
    geminiApiKey: raw.geminiApiKey,
    clearGeminiApiKey: raw.clearGeminiApiKey,
    deepseekApiKey: raw.deepseekApiKey,
    clearDeepseekApiKey: raw.clearDeepseekApiKey,
    usersDayminusApiKey: raw.usersDayminusApiKey,
    clearUsersDayminusApiKey: raw.clearUsersDayminusApiKey,
    happWhitelistCryptLine: raw.happWhitelistCryptLine,
    clearHappWhitelistCryptLine: raw.clearHappWhitelistCryptLine,
  };
  const prev = getPanelSettings();
  const next = {
    ...prev,
    panel: { ...prev.panel, ...(body.settings?.panel ?? {}) },
    ui: {
      ...prev.ui,
      ...(body.settings?.ui
        ? {
            theme: body.settings.ui.theme ?? prev.ui.theme,
            language:
              body.settings.ui.language !== undefined
                ? normalizePanelLanguage(body.settings.ui.language)
                : (prev.ui.language ?? "ru"),
            accentColor: body.settings.ui.accentColor ?? prev.ui.accentColor,
            showHints:
              body.settings.ui.showHints !== undefined ? body.settings.ui.showHints === true : prev.ui.showHints,
            timezone: body.settings.ui.timezone ?? prev.ui.timezone,
            webAppPreviewEnabled:
              body.settings.ui.webAppPreviewEnabled !== undefined
                ? body.settings.ui.webAppPreviewEnabled !== false
                : prev.ui.webAppPreviewEnabled,
            webAppDesktopFullscreen:
              body.settings.ui.webAppDesktopFullscreen !== undefined
                ? body.settings.ui.webAppDesktopFullscreen === true
                : prev.ui.webAppDesktopFullscreen,
            webAppDesktopLayout:
              body.settings.ui.webAppDesktopLayout === 1 ||
              body.settings.ui.webAppDesktopLayout === 2 ||
              body.settings.ui.webAppDesktopLayout === 3 ||
              body.settings.ui.webAppDesktopLayout === 4
                ? body.settings.ui.webAppDesktopLayout
                : (prev.ui.webAppDesktopLayout ?? 1),
            webAppNewDesign: true,
            webAppAccent:
              body.settings.ui.webAppAccent !== undefined
                ? normalizePanelWebAppAccent(body.settings.ui.webAppAccent)
                : prev.ui.webAppAccent,
            webAppNewYearTheme:
              body.settings.ui.webAppNewYearTheme !== undefined
                ? body.settings.ui.webAppNewYearTheme === true
                : prev.ui.webAppNewYearTheme,
            showUserTraffic:
              body.settings.ui.showUserTraffic !== undefined
                ? body.settings.ui.showUserTraffic !== false
                : prev.ui.showUserTraffic,
            showOnlineStatus:
              body.settings.ui.showOnlineStatus !== undefined
                ? body.settings.ui.showOnlineStatus !== false
                : (prev.ui.showOnlineStatus ?? true),
            advancedProtocolSettings:
              body.settings.ui.advancedProtocolSettings !== undefined
                ? body.settings.ui.advancedProtocolSettings === true
                : (body.settings as { admin?: { advancedProtocolSettings?: boolean } })?.admin?.advancedProtocolSettings !== undefined
                  ? (body.settings as { admin?: { advancedProtocolSettings?: boolean } }).admin?.advancedProtocolSettings === true
                  : prev.ui.advancedProtocolSettings ?? false,
          }
        : {}),
    },
    sections: { ...prev.sections, ...(body.settings?.sections ?? {}) },
    telegram: {
      ...prev.telegram,
      ...(body.settings?.telegram
        ? {
            adminIds: body.settings.telegram.adminIds ?? prev.telegram.adminIds,
            login2faEnabled:
              body.settings.telegram.login2faEnabled !== undefined
                ? body.settings.telegram.login2faEnabled === true
                : prev.telegram.login2faEnabled,
            webAppAdminPanelEnabled:
              body.settings.telegram.webAppAdminPanelEnabled !== undefined
                ? body.settings.telegram.webAppAdminPanelEnabled !== false
                : prev.telegram.webAppAdminPanelEnabled,
            buttonColors: body.settings.telegram.buttonColors
              ? normalizeTelegramButtonColors(body.settings.telegram.buttonColors)
              : prev.telegram.buttonColors,
            aiAssistantEnabled:
              body.settings.telegram.aiAssistantEnabled !== undefined
                ? body.settings.telegram.aiAssistantEnabled === true
                : prev.telegram.aiAssistantEnabled,
            geminiModel: body.settings.telegram.geminiModel ?? prev.telegram.geminiModel,
            geminiHttpsProxy:
              body.settings.telegram.geminiHttpsProxy !== undefined
                ? String(body.settings.telegram.geminiHttpsProxy)
                : prev.telegram.geminiHttpsProxy,
            geminiSshHost:
              body.settings.telegram.geminiSshHost !== undefined
                ? String(body.settings.telegram.geminiSshHost)
                : prev.telegram.geminiSshHost,
          }
        : {}),
    },
    security: {
      ...prev.security,
      ...(body.settings?.security
        ? {
            maskSecrets:
              body.settings.security.maskSecrets !== undefined
                ? body.settings.security.maskSecrets === true
                : prev.security.maskSecrets,
            confirmDangerousActions:
              body.settings.security.confirmDangerousActions !== undefined
                ? body.settings.security.confirmDangerousActions === true
                : prev.security.confirmDangerousActions,
            autoLogoutMinutes:
              body.settings.security.autoLogoutMinutes !== undefined
                ? body.settings.security.autoLogoutMinutes
                : prev.security.autoLogoutMinutes,
            rknCheckEnabled:
              typeof body.settings.security.rknCheckEnabled === "boolean"
                ? body.settings.security.rknCheckEnabled
                : prev.security.rknCheckEnabled,
            manualTrafficAdjust:
              body.settings.security.manualTrafficAdjust !== undefined
                ? body.settings.security.manualTrafficAdjust === true
                : prev.security.manualTrafficAdjust,
            trafficFillEnabled:
              body.settings.security.trafficFillEnabled !== undefined
                ? body.settings.security.trafficFillEnabled === true
                : prev.security.trafficFillEnabled,
            trafficFillDailyGb:
              typeof body.settings.security.trafficFillDailyGb === "number" && body.settings.security.trafficFillDailyGb > 0
                ? Number(body.settings.security.trafficFillDailyGb)
                : (prev.security.trafficFillDailyGb ?? 2.5),
            panelAccessPath:
              body.settings.security.panelAccessPath !== undefined
                ? String(body.settings.security.panelAccessPath)
                : prev.security.panelAccessPath,
          }
        : {}),
    },
    vpnDisplay: { ...prev.vpnDisplay, ...(body.settings?.vpnDisplay ?? {}) },
    aiAgents: {
      deepseekModel:
        body.settings?.aiAgents?.deepseekModel !== undefined
          ? String(body.settings.aiAgents.deepseekModel).trim().slice(0, 80) || "deepseek-chat"
          : (prev.aiAgents?.deepseekModel ?? "deepseek-chat"),
      deepseekBaseUrl:
        body.settings?.aiAgents?.deepseekBaseUrl !== undefined
          ? String(body.settings.aiAgents.deepseekBaseUrl).trim().slice(0, 300) || "https://api.deepseek.com"
          : (prev.aiAgents?.deepseekBaseUrl ?? "https://api.deepseek.com"),
      deepseekPrompt:
        body.settings?.aiAgents?.deepseekPrompt !== undefined
          ? String(body.settings.aiAgents.deepseekPrompt).trim().slice(0, 4000)
          : (prev.aiAgents?.deepseekPrompt ?? ""),
    },
  };
  if (body.settings?.vpnDisplay !== undefined) {
    const deployedIds = listDeployedServers().map((s) => s.id);
    const incoming = body.settings.vpnDisplay;
    let entryOrder =
      incoming.entryOrder !== undefined
        ? normalizeGlobalVpnDisplayEntryOrder(incoming.entryOrder)
        : normalizeGlobalVpnDisplayEntryOrder(prev.vpnDisplay?.entryOrder ?? []);
    if ((!entryOrder.length || incoming.entryOrder === undefined) && Array.isArray(incoming.serverOrder)) {
      const fromServers = entryOrderFromServerOrder(incoming.serverOrder);
      if (fromServers.length) entryOrder = normalizeGlobalVpnDisplayEntryOrder(fromServers);
    }
    const serverOrder = normalizeVpnServerOrder(vlessIdsFromEntryOrder(entryOrder), deployedIds);
    next.vpnDisplay = { serverOrder, entryOrder };
  }
  if (!String(next.panel.title ?? "").trim()) {
    res.status(400).json({ error: "title_required" });
    return;
  }
  next.panel.title = String(next.panel.title).trim().slice(0, 120);
  next.panel.subtitle = String(next.panel.subtitle ?? "").trim().slice(0, 240);
  next.panel.brandName = String(next.panel.brandName ?? "").trim().slice(0, 80);
  next.panel.telegramFooter = String(next.panel.telegramFooter ?? "").trim().slice(0, 500);
  next.panel.shopReviewKeyword = String(next.panel.shopReviewKeyword ?? "").trim().slice(0, 80);
  const prevBanner = prev.panel.subscriptionBanner ?? defaultPanelSettings().panel.subscriptionBanner;
  const bannerIn = body.settings?.panel?.subscriptionBanner;
  if (bannerIn) {
    let tgUrl = String(bannerIn.telegramUrl ?? prevBanner.telegramUrl ?? "").trim();
    if (tgUrl.startsWith("@")) tgUrl = `https://t.me/${tgUrl.slice(1)}`;
    next.panel.subscriptionBanner = {
      enabled: bannerIn.enabled === true,
      text: String(bannerIn.text ?? prevBanner.text ?? "").trim().slice(0, 2000),
      whitelistText: String(
        (bannerIn as { whitelistText?: unknown }).whitelistText ?? prevBanner.whitelistText ?? "",
      )
        .trim()
        .slice(0, 2000),
      telegramUrl: tgUrl.slice(0, 500),
      telegramLinkText:
        String(bannerIn.telegramLinkText ?? prevBanner.telegramLinkText ?? "тех. поддержку").trim().slice(0, 120) ||
        "тех. поддержку",
    };
  } else if (!next.panel.subscriptionBanner) {
    next.panel.subscriptionBanner = { ...prevBanner };
  }
  const offerIn = body.settings?.panel?.whitelistOffer;
  if (offerIn !== undefined) {
    next.panel.whitelistOffer = normalizeWhitelistOffer(offerIn);
  } else {
    next.panel.whitelistOffer = normalizeWhitelistOffer(next.panel.whitelistOffer ?? prev.panel.whitelistOffer);
  }
  next.panel.decoyShop = normalizeDecoyShop(
    body.settings?.panel?.decoyShop ?? next.panel.decoyShop ?? prev.panel.decoyShop,
  );
  try {
    validateSections(next.sections);
  } catch {
    res.status(400).json({ error: "at_least_one_section" });
    return;
  }
  if (body.settings?.telegram?.adminIds) {
    next.telegram.adminIds = body.settings.telegram.adminIds
      .map((x) => Math.floor(Number(x)))
      .filter((n) => Number.isFinite(n) && n > 0);
  }
  if (body.settings?.telegram?.buttonColors) {
    next.telegram.buttonColors = normalizeTelegramButtonColors(body.settings.telegram.buttonColors);
  }
  if (body.settings?.telegram && "aiAssistantEnabled" in body.settings.telegram) {
    next.telegram.aiAssistantEnabled = body.settings.telegram.aiAssistantEnabled === true;
  }
  if (body.settings?.telegram && "geminiModel" in body.settings.telegram) {
    const m = String(body.settings.telegram.geminiModel ?? "")
      .trim()
      .slice(0, 80);
    next.telegram.geminiModel = m || prev.telegram.geminiModel || "gemini-3.5-flash-lite";
  }
  if (body.settings?.telegram && "geminiHttpsProxy" in body.settings.telegram) {
    const parsed = parseGeminiHttpsProxy(body.settings.telegram.geminiHttpsProxy);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    next.telegram.geminiHttpsProxy = parsed.value;
  }
  if (body.settings?.telegram && "geminiSshHost" in body.settings.telegram) {
    next.telegram.geminiSshHost = String(body.settings.telegram.geminiSshHost ?? "").trim().slice(0, 253);
  }
  if (body.settings?.ui && "webAppPreviewEnabled" in body.settings.ui) {
    next.ui.webAppPreviewEnabled = body.settings.ui.webAppPreviewEnabled === true;
  }
  if (body.settings?.ui && "webAppDesktopFullscreen" in body.settings.ui) {
    next.ui.webAppDesktopFullscreen = body.settings.ui.webAppDesktopFullscreen === true;
  }
  if (body.settings?.ui && "webAppDesktopLayout" in body.settings.ui) {
    const l = Number(body.settings.ui.webAppDesktopLayout);
    if (l === 1 || l === 2 || l === 3 || l === 4) {
      next.ui.webAppDesktopLayout = l;
    }
  }
  next.ui.webAppNewDesign = true;
  if (body.settings?.ui && "webAppAccent" in body.settings.ui) {
    next.ui.webAppAccent = normalizePanelWebAppAccent(body.settings.ui.webAppAccent);
  }
  if (body.settings?.ui && "webAppNewYearTheme" in body.settings.ui) {
    next.ui.webAppNewYearTheme = body.settings.ui.webAppNewYearTheme === true;
  }
  if (body.settings?.ui && "showUserTraffic" in body.settings.ui) {
    next.ui.showUserTraffic = body.settings.ui.showUserTraffic === true;
  }
  if (body.settings?.ui && "showOnlineStatus" in body.settings.ui) {
    next.ui.showOnlineStatus = body.settings.ui.showOnlineStatus !== false;
  }
  if (body.settings?.security && "trafficFillDailyGb" in body.settings.security) {
    const val = Number(body.settings.security.trafficFillDailyGb);
    if (!Number.isNaN(val) && val > 0) next.security.trafficFillDailyGb = val;
  }
  if (body.settings?.ui && "advancedProtocolSettings" in body.settings.ui) {
    next.ui.advancedProtocolSettings = body.settings.ui.advancedProtocolSettings === true;
  } else if ((body.settings as { admin?: { advancedProtocolSettings?: boolean } })?.admin && "advancedProtocolSettings" in (body.settings as { admin?: { advancedProtocolSettings?: boolean } }).admin!) {
    next.ui.advancedProtocolSettings = (body.settings as { admin?: { advancedProtocolSettings?: boolean } }).admin!.advancedProtocolSettings === true;
  }
  if (body.settings?.security && "panelAccessPath" in body.settings.security) {
    const normalized = normalizePanelAccessPath(body.settings.security.panelAccessPath);
    const pathErr = validatePanelAccessPath(normalized);
    if (pathErr) {
      res.status(400).json({ error: pathErr });
      return;
    }
    if (prev.security.panelDisabled === true && !normalized) {
      res.status(400).json({
        error: "cannot_clear_panel_access_path_while_disabled",
        message: "Нельзя отключить секретный путь, пока панель находится в режиме изоляции",
      });
      return;
    }
    next.security.panelAccessPath = normalized;
  }
  if (body.botToken != null && String(body.botToken).trim()) {
    const token = String(body.botToken).trim();
    if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(token)) {
      res.status(400).json({ error: "invalid_bot_token" });
      return;
    }
    setPanelBotToken(token);
    clearCachedBotUsername();
    logSettingsAction("Telegram bot token updated (value not logged)");
  }
  if (body.clearGeminiApiKey === true) {
    setPanelGeminiApiKey(null);
    logSettingsAction("Gemini API key cleared");
  } else if (body.geminiApiKey != null && String(body.geminiApiKey).trim()) {
    const key = String(body.geminiApiKey).trim();
    if (key.length < 16 || key.length > 512) {
      res.status(400).json({ error: "invalid_gemini_api_key" });
      return;
    }
    setPanelGeminiApiKey(key);
    logSettingsAction("Gemini API key updated (value not logged)");
  }
  if (body.clearDeepseekApiKey === true) {
    setPanelDeepseekApiKey(null);
    logSettingsAction("DeepSeek API key cleared");
  } else if (body.deepseekApiKey != null && String(body.deepseekApiKey).trim()) {
    const key = String(body.deepseekApiKey).trim();
    if (key.length < 8 || key.length > 512) {
      res.status(400).json({ error: "invalid_deepseek_api_key" });
      return;
    }
    setPanelDeepseekApiKey(key);
    logSettingsAction("DeepSeek API key updated (value not logged)");
  }
  if (body.clearUsersDayminusApiKey === true) {
    setPanelUsersDayminusApiKey(null);
    logSettingsAction("Users dayminus API key cleared");
  } else if (body.usersDayminusApiKey != null && String(body.usersDayminusApiKey).trim()) {
    const key = String(body.usersDayminusApiKey).trim();
    if (key.length < 8 || key.length > 256) {
      res.status(400).json({ error: "invalid_users_dayminus_api_key" });
      return;
    }
    setPanelUsersDayminusApiKey(key);
    logSettingsAction("Users dayminus API key updated (value not logged)");
  }
  if (body.clearHappWhitelistCryptLine === true) {
    setPanelHappWhitelistLine(null);
    logSettingsAction("Happ whitelist crypt line cleared");
  } else if (body.happWhitelistCryptLine != null && String(body.happWhitelistCryptLine).trim()) {
    const line = String(body.happWhitelistCryptLine).trim();
    if (line.length > 8192) {
      res.status(400).json({ error: "invalid_happ_whitelist_crypt_line" });
      return;
    }
    setPanelHappWhitelistLine(line);
    logSettingsAction("Happ whitelist crypt line updated (value not logged)");
  }
  const saved = savePanelSettings(next);
  if (body.settings?.vpnDisplay !== undefined) {
    const prevEntry = prev.vpnDisplay?.entryOrder ?? [];
    const nextEntry = saved.vpnDisplay.entryOrder;
    const orderChanged =
      prevEntry.length !== nextEntry.length || prevEntry.some((k, i) => k !== nextEntry[i]);
    if (orderChanged) {
      const applied = applyVpnDisplayOrderToAllUsers(nextEntry);
      logSettingsAction(`VPN display entry order updated (users reordered: ${applied.updated_users})`);
    }
  }
  if (body.settings?.panel?.title && body.settings.panel.title !== prev.panel.title) {
    logSettingsAction(`Panel title changed to "${saved.panel.title}"`);
  }
  if (body.settings?.sections) {
    logSettingsAction("Section visibility updated");
  }
  res.json(exportSettingsForClient(saved));
});

router.post("/avatar", (req, res) => {
  const body = req.body as { photo_base64?: unknown; photo_mime?: unknown };
  const parsed = body.photo_base64 != null ? parseDataUrl(String(body.photo_base64)) : null;
  if (!parsed) {
    res.status(400).json({ error: "invalid_avatar" });
    return;
  }
  try {
    const rel = savePanelAvatar(parsed.bytes, String(body.photo_mime ?? parsed.mime));
    const prev = getPanelSettings();
    const saved = savePanelSettings({ ...prev, panel: { ...prev.panel, avatarPath: rel } });
    logSettingsAction("Panel avatar updated");
    res.json(exportSettingsForClient(saved));
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    res.status(400).json({ error: msg });
  }
});

router.delete("/avatar", (_req, res) => {
  deletePanelAvatarFiles();
  const prev = getPanelSettings();
  const saved = savePanelSettings({ ...prev, panel: { ...prev.panel, avatarPath: null } });
  logSettingsAction("Panel avatar removed");
  res.json(exportSettingsForClient(saved));
});

router.post("/reset", (_req, res) => {
  deletePanelAvatarFiles();
  deletePanelMenuImageFiles();
  const saved = resetPanelSettings();
  logSettingsAction("Settings reset to defaults");
  res.json(exportSettingsForClient(saved));
});

router.post("/import", (req, res) => {
  const raw = req.body as { settings?: PanelSettings };
  if (!raw.settings) {
    res.status(400).json({ error: "settings_required" });
    return;
  }
  const merged = {
    ...defaultPanelSettings(),
    ...raw.settings,
    panel: { ...defaultPanelSettings().panel, ...(raw.settings.panel ?? {}) },
    ui: { ...defaultPanelSettings().ui, ...(raw.settings.ui ?? {}) },
    sections: { ...defaultPanelSettings().sections, ...(raw.settings.sections ?? {}) },
    telegram: {
      ...defaultPanelSettings().telegram,
      ...(raw.settings.telegram ?? {}),
      buttonColors: normalizeTelegramButtonColors(raw.settings.telegram?.buttonColors),
    },
    security: { ...defaultPanelSettings().security, ...(raw.settings.security ?? {}) },
    vpnDisplay: {
      serverOrder: Array.isArray(raw.settings.vpnDisplay?.serverOrder)
        ? normalizeVpnServerOrder(
            raw.settings.vpnDisplay.serverOrder,
            listDeployedServers().map((s) => s.id),
          )
        : [],
      entryOrder: normalizeGlobalVpnDisplayEntryOrder(
        raw.settings.vpnDisplay?.entryOrder ??
          entryOrderFromServerOrder(raw.settings.vpnDisplay?.serverOrder),
      ),
    },
  };
  if (!String(merged.panel.title ?? "").trim()) {
    res.status(400).json({ error: "title_required" });
    return;
  }
  try {
    validateSections(merged.sections);
  } catch {
    res.status(400).json({ error: "at_least_one_section" });
    return;
  }
  const saved = savePanelSettings(merged);
  logSettingsAction("Settings imported from JSON");
  res.json(exportSettingsForClient(saved));
});

router.post("/telegram/test-bot", async (req, res) => {
  const body = req.body as { botToken?: unknown };
  const token =
    body.botToken != null && String(body.botToken).trim()
      ? String(body.botToken).trim()
      : getTelegramBotToken();
  if (!token) {
    res.status(400).json({ ok: false, error: "token_not_configured" });
    return;
  }
  try {
    const r = await fetch(`${telegramApiBase()}/bot${token}/getMe`);
    const data = (await r.json()) as { ok?: boolean; result?: { username?: string; first_name?: string }; description?: string };
    if (!data.ok) {
      res.json({ ok: false, error: data.description ?? "telegram_error" });
      return;
    }
    if (data.result?.username && (!body.botToken || String(body.botToken).trim() === getTelegramBotToken())) {
      setCachedBotUsername(data.result.username);
    }
    res.json({
      ok: true,
      username: data.result?.username ?? null,
      name: data.result?.first_name ?? null,
      message: "Бот подключен",
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/telegram/test-message", async (req, res) => {
  const settings = getPanelSettings();
  const adminId = getEffectiveTelegramAdminIds(settings)[0];
  const token = getTelegramBotToken();
  if (!token || !adminId) {
    res.status(400).json({ ok: false, error: "telegram_not_configured" });
    return;
  }
  try {
    const r = await fetch(`${telegramApiBase()}/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: adminId,
        text: "Тестовое сообщение из панели управления",
      }),
    });
    const data = (await r.json()) as { ok?: boolean; description?: string };
    if (!data.ok) {
      res.json({ ok: false, error: data.description ?? "send_failed" });
      return;
    }
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : String(e) });
  }
});

const panelDisableRateLimiter = createRateLimiter({
  windowMs: 60_000,
  max: process.env.NODE_ENV === "test" || Boolean(process.env.VITEST) ? 1000 : 10,
  message: "Слишком много попыток. Попробуйте через минуту.",
});

router.post("/panel-disable/request-code", panelDisableRateLimiter, async (req, res) => {
  const { resolveAdminIdentity, verifyAdminPassword } = await import("../adminCredentials.js");
  const identity = resolveAdminIdentity();
  const password = String((req.body as { password?: unknown })?.password ?? "");
  if (!identity || !(await verifyAdminPassword(password, identity.passwordHash))) {
    res.status(401).json({ error: "invalid_password", message: "Неверный пароль администратора" });
    return;
  }

  const currentSettings = getPanelSettings();
  if (currentSettings.security.panelDisabled === true) {
    res.status(400).json({
      error: "already_disabled",
      message: "Панель уже находится в режиме изоляции",
    });
    return;
  }

  const secretPath = String(currentSettings.security.panelAccessPath ?? "").trim();
  if (!secretPath) {
    res.status(400).json({
      error: "no_panel_access_path",
      message: "Для отключения панели сначала задайте секретное слово доступа в настройках безопасности",
    });
    return;
  }

  const token = getPanelBotToken();
  const adminIds = getEffectiveTelegramAdminIds(currentSettings);
  const adminChatId = adminIds[0];
  if (!token || !adminChatId) {
    res.status(400).json({
      error: "no_telegram_admin",
      message: "Для отправки кода необходимо настроить токен Telegram-бота и указать Admin ID в настройках Telegram",
    });
    return;
  }

  const code = String(randomInt(1000, 10000));
  req.session.pending_panel_disable = {
    code,
    expires_at: Date.now() + 30_000,
    attempts_left: 3,
  };

  const messageText =
    `⚠️ <b>Запрос на ОТКЛЮЧЕНИЕ панели VPN</b>\n\n` +
    `Одноразовый код подтверждения:\n` +
    `<code>${code}</code>\n\n` +
    `⏱ <i>Это сообщение автоматически удалится через 30 секунд.</i>`;

  try {
    const messageId = await sendTelegramHtml(adminChatId, messageText);
    if (typeof messageId === "number") {
      if (req.session.pending_panel_disable) {
        req.session.pending_panel_disable.message_id = messageId;
        req.session.pending_panel_disable.chat_id = adminChatId;
      }
      const timer = setTimeout(() => {
        void deleteTelegramMessage(adminChatId, messageId).catch(() => {});
      }, 30_000);
      timer.unref?.();
    }
    res.json({ ok: true, expires_in_seconds: 30 });
  } catch (e) {
    req.session.pending_panel_disable = undefined;
    res.status(503).json({
      error: "tg_send_failed",
      message: "Не удалось отправить сообщение в Telegram: " + (e instanceof Error ? e.message : String(e)),
    });
  }
});

router.post("/panel-disable/confirm", panelDisableRateLimiter, async (req, res) => {
  const pending = req.session.pending_panel_disable;
  if (!pending) {
    res.status(400).json({ error: "no_pending_disable", message: "Нет активного запроса на отключение" });
    return;
  }

  if (Date.now() > pending.expires_at) {
    req.session.pending_panel_disable = undefined;
    res.status(400).json({
      error: "code_expired",
      message: "Время действия кода (30 секунд) истекло. Запросите код заново.",
    });
    return;
  }

  if (getPanelSettings().security.panelDisabled === true) {
    req.session.pending_panel_disable = undefined;
    res.status(400).json({ error: "already_disabled", message: "Панель уже находится в режиме изоляции" });
    return;
  }

  const code = String((req.body as { code?: unknown })?.code ?? "").trim();
  if (code !== pending.code) {
    const attemptsLeft = Math.max(0, pending.attempts_left - 1);
    if (attemptsLeft <= 0) {
      req.session.pending_panel_disable = undefined;
      res.status(400).json({ error: "code_invalid", message: "Неверный код. Попытки исчерпаны.", attempts_left: 0 });
      return;
    }
    req.session.pending_panel_disable = { ...pending, attempts_left: attemptsLeft };
    res.status(400).json({ error: "code_invalid", message: "Неверный код подтверждения", attempts_left: attemptsLeft });
    return;
  }

  req.session.pending_panel_disable = undefined;
  if (pending.chat_id && pending.message_id) {
    void deleteTelegramMessage(pending.chat_id, pending.message_id).catch(() => {});
  }

  const prev = getPanelSettings();
  const updated = savePanelSettings({
    ...prev,
    security: {
      ...prev.security,
      panelDisabled: true,
    },
  });

  const adminIds = getEffectiveTelegramAdminIds(updated);
  if (adminIds[0]) {
    const secretPath = updated.security.panelAccessPath || "";
    const notifyText =
      `🔴 <b>Панель VPN переведена в режим изоляции</b>\n` +
      `Telegram-бот и WebApp остановлены. Доступ к админке: /${secretPath}`;
    void sendTelegramHtml(adminIds[0], notifyText).catch(() => {});
  }

  logSettingsAction("Panel transitioned to disabled/isolation mode");
  res.json({ ok: true, panelDisabled: true });
});

router.post("/panel-disable/restore", panelDisableRateLimiter, async (req, res) => {
  const { resolveAdminIdentity, verifyAdminPassword } = await import("../adminCredentials.js");
  const identity = resolveAdminIdentity();
  const password = String((req.body as { password?: unknown })?.password ?? "");
  if (!identity || !(await verifyAdminPassword(password, identity.passwordHash))) {
    res.status(401).json({ error: "invalid_password", message: "Неверный пароль администратора" });
    return;
  }

  const prev = getPanelSettings();
  if (prev.security.panelDisabled === false) {
    res.json({ ok: true, panelDisabled: false });
    return;
  }

  const updated = savePanelSettings({
    ...prev,
    security: {
      ...prev.security,
      panelDisabled: false,
    },
  });

  const adminIds = getEffectiveTelegramAdminIds(updated);
  if (adminIds[0]) {
    const notifyText =
      `🟢 <b>Панель VPN включена</b>\n` +
      `Telegram-бот и WebApp возобновили нормальную работу.`;
    void sendTelegramHtml(adminIds[0], notifyText).catch(() => {});
  }

  logSettingsAction("Panel restored from disabled/isolation mode");
  res.json({ ok: true, panelDisabled: false });
});

export default router;
