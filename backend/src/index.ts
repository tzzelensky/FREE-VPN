import { startManagedTls } from "./managedPanel.js";
import dns from "node:dns";
dns.setDefaultResultOrder("ipv4first");
import "dotenv/config";

process.on("unhandledRejection", (reason) => {
  const msg = reason instanceof Error ? reason.stack ?? reason.message : String(reason);
  console.error("[process] unhandledRejection:", msg);
  try {
    recordSystemLog({
      level: "error",
      category: "system",
      source: "system",
      action: "unhandled_rejection",
      message: `unhandledRejection: ${msg.slice(0, 300)}`,
      meta: { stack: msg.slice(0, 2000) },
    });
  } catch {
    /* ignore before log store init */
  }
});
process.on("uncaughtException", (err) => {
  const msg = err instanceof Error ? err.stack ?? err.message : String(err);
  console.error("[process] uncaughtException:", msg);
  try {
    recordSystemLog({
      level: "error",
      category: "system",
      source: "system",
      action: "uncaught_exception",
      message: `uncaughtException: ${msg.slice(0, 300)}`,
      meta: { stack: msg.slice(0, 2000) },
    });
  } catch {
    /* ignore before log store init */
  }
});
import { initDb, syncAllUsersDeviceLimitFromGlobal } from "./db.js";
import { flushDeferredStoreWrite } from "./db/store.js";
import { flushDeferredVaultWrite } from "./vault/configVaultStore.js";
import { initSurveyDb } from "./surveyDb.js";
import { initPanelSettings } from "./panelSettings.js";
import { initStatisticsStore } from "./statisticsStore.js";
import { getDeviceLimitSettings, setDeviceLimitSettings } from "./deviceLimitStore.js";
import {
  getTelegramBotToken,
  getTelegramWebhookSecret,
  isTelegramLongPollingEnabled,
  isTelegramWebhookEnabled,
} from "./telegram/env.js";
import { startTelegramLongPolling } from "./telegram/polling.js";
import { resolveTelegramBotUsername } from "./telegram/api.js";
import { startAutoTrafficNotifyLoop } from "./telegram/trafficNotify.js";
import { startAutoExpiryNotifyLoop } from "./telegram/expiryNotify.js";
import { startExpiredSubscriptionAccessLoop } from "./expiryAccessEnforce.js";
import { startConfigVaultAutoCheckLoop } from "./configVaultAutoCheck.js";
import { startConfigVaultSyncLoop, stopConfigVaultSyncLoop } from "./configVaultSyncLoop.js";
import { startPaymentSessionsLifecycleLoop, stopPaymentSessionsLifecycleLoop } from "./services/paymentSessionsLifecycle.js";
import { syncConfigVaultGeminiTags } from "./configVaultDb.js";
import { migrateWhitelistVaultToConfigVault } from "./whitelistVaultDb.js";
import { startXrayLogsAutoCleanLoop } from "./xrayLogsAutoClean.js";
import { startTrafficFillLoop, stopTrafficFillLoop } from "./trafficFillService.js";
import { initDailyGiftStore } from "./dailyGiftStore.js";
import { initAutoCommunicationsStore } from "./autoCommunicationsStore.js";
import { initTriggerMailingsStore } from "./triggerMailingsStore.js";
import { initTriggerMailingsHistoryStore } from "./triggerMailingsHistoryStore.js";
import { startTriggerMailingsLoop } from "./triggerMailingsService.js";
import { initScheduledMailingsStore } from "./scheduledMailingsStore.js";
import { startScheduledMailingsLoop } from "./scheduledMailingsService.js";
import { startDailyGiftNotifyLoop } from "./telegram/dailyGiftNotify.js";
import { createApp } from "./createApp.js";
import { settlePendingReferralRewards } from "./referralRewardOffer.js";
import { startDocumentChecksumLoop } from "./documentStorage.js";
import { assertTestHooksSafe } from "./testHooks.js";
import { assertLocalDevWebAppSafe } from "./telegram/webAppInitData.js";
import { workerRegistry } from "./workerRegistry.js";
import { startServerLoadSampler } from "./serverLoadMetrics.js";
import { startSystemAvailabilityMonitorLoop } from "./systemAvailabilityMonitor.js";
import {
  initSystemLogsStore,
  recordSystemLog,
  shutdownSystemLogsAsync,
  startSystemLogsPruneLoop,
} from "./systemLogsStore.js";
import { getTelegramAdminIds } from "./telegram/env.js";
import { sendTelegramHtmlKeep } from "./telegram/api.js";
import { escHtml } from "./telegram/format.js";

assertTestHooksSafe();
assertLocalDevWebAppSafe();
initDb();
startDocumentChecksumLoop();
initSurveyDb();
initPanelSettings();
initSystemLogsStore();
initStatisticsStore();
initDailyGiftStore();
initAutoCommunicationsStore();
initTriggerMailingsStore();
initTriggerMailingsHistoryStore();
initScheduledMailingsStore();
migrateWhitelistVaultToConfigVault();
void syncConfigVaultGeminiTags().catch((e) => console.error("[config-vault] initial Gemini sync error:", e));

{
  let dl = getDeviceLimitSettings();
  if (!dl.enabled && dl.default_slots > 1) {
    dl = setDeviceLimitSettings({ enabled: true });
    console.log(`[device-limit] auto-enabled (default_slots=${dl.default_slots})`);
  }
  if (dl.enabled && dl.limit_scope === "all") {
    const n = syncAllUsersDeviceLimitFromGlobal(dl.default_slots);
    if (n > 0) console.log(`[device-limit] synced ${n} subscriptions to default_slots=${dl.default_slots}`);
  }
}

{
  const tgToken = getTelegramBotToken();
  const tgSecret = getTelegramWebhookSecret();
  const poll = isTelegramLongPollingEnabled();
  if (tgToken && poll) {
    console.log(
      "[telegram] Long polling: домен не нужен. Убедитесь, что в BotFather нет активного вебхука на чужой URL — при старте выполняется deleteWebhook.",
    );
  } else if (tgToken && !tgSecret) {
    console.warn(
      "[telegram] Задан TELEGRAM_BOT_TOKEN, но нет TELEGRAM_WEBHOOK_SECRET. Либо добавьте секрет и вебхук, либо для теста без домена: TELEGRAM_POLLING=1 в .env",
    );
  }
  if (!tgToken && tgSecret) {
    console.warn(
      "[telegram] Задан TELEGRAM_WEBHOOK_SECRET без TELEGRAM_BOT_TOKEN — вебхук не подключён.",
    );
  }
}

const app = createApp();
const tlsServer = startManagedTls(app);
const PORT = Number(process.env.PORT) || 4000;

const server = app.listen(PORT, process.env.LISTEN_HOST?.trim() || "127.0.0.1", () => {
  console.log(`API http://127.0.0.1:${PORT}  (и http://localhost:${PORT})`);
  void settlePendingReferralRewards().catch((e) =>
    console.error("[referral] settle pending:", e instanceof Error ? e.message : e),
  );
  if (isTelegramWebhookEnabled()) {
    const hint = process.env.PUBLIC_API_URL ?? `http://127.0.0.1:${PORT}`;
    console.log(
      `[telegram] Вебхук: POST ${hint.replace(/\/$/, "")}/api/telegram/webhook/<TELEGRAM_WEBHOOK_SECRET>`,
    );
  }
  if (isTelegramLongPollingEnabled() && getTelegramBotToken()) {
    void startTelegramLongPolling().catch((e) =>
      console.error("[telegram] polling crashed:", e instanceof Error ? e.message : e),
    );
  }
  if (getTelegramBotToken()) {
    void resolveTelegramBotUsername().catch(() => {});
    startAutoTrafficNotifyLoop();
    startAutoExpiryNotifyLoop();
    startDailyGiftNotifyLoop();
    startTriggerMailingsLoop();
    startScheduledMailingsLoop();
  } else {
    workerRegistry.markStopped("trafficNotify");
    workerRegistry.markStopped("expiryNotify");
    workerRegistry.markStopped("dailyGiftNotify");
    workerRegistry.markStopped("triggerMailings");
    workerRegistry.markStopped("scheduledMailings");
  }
  // Всегда: снимать истёкших с узлов (не зависит от Telegram).
  startExpiredSubscriptionAccessLoop();
  startConfigVaultAutoCheckLoop();
  startConfigVaultSyncLoop();
  startXrayLogsAutoCleanLoop();
  startTrafficFillLoop();
  startServerLoadSampler();
  startSystemAvailabilityMonitorLoop();
  startSystemLogsPruneLoop();
  startPaymentSessionsLifecycleLoop();
  workerRegistry.startWatchdogLoop(async (issue) => {
    recordSystemLog({
      level: "error",
      category: "system",
      source: "worker",
      action: "worker_watchdog_alert",
      message: `Watchdog воркера «${issue.name}» (${issue.workerId}): ${issue.detail}`,
      meta: issue,
    });
    if (getTelegramBotToken()) {
      const html =
        `🚨 <b>Watchdog воркеров</b>\n\n` +
        `Воркер: <b>${escHtml(issue.name)}</b> (<code>${escHtml(issue.workerId)}</code>)\n` +
        `Проблема: ${escHtml(issue.detail)}`;
      for (const chatId of getTelegramAdminIds()) {
        await sendTelegramHtmlKeep(chatId, html).catch(() => undefined);
      }
    }
  });
});

let shuttingDown = false;
function flushAllDeferredStores(): void {
  flushDeferredStoreWrite();
  flushDeferredVaultWrite();
}
function gracefulShutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[process] received ${signal}, flushing stores and shutting down…`);
  stopConfigVaultSyncLoop();
  stopTrafficFillLoop();
  stopPaymentSessionsLifecycleLoop();
  workerRegistry.stopWatchdogLoop();
  flushAllDeferredStores();
  const forceExitTimer = setTimeout(() => {
    flushAllDeferredStores();
    process.exit(0);
  }, 5_000);
  forceExitTimer.unref?.();
  tlsServer?.close();
  server.close(() => {
    flushAllDeferredStores();
    void shutdownSystemLogsAsync().finally(() => process.exit(0));
  });
}

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));

export { app, createApp };
