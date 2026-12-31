import type {
  BotHunterOutageReason,
  BotHunterTaskStatus,
} from "./botHunterTypes.js";
import {
  getActiveBotHunterAccounts,
  getBotHunterSettings,
  pickNextUnusedAccountForBot,
  isVaultGroupRotated,
  markVaultGroupRotated,
} from "./botHunterStore.js";
import {
  addHarvestedTrialToConfigVault,
  deleteBotHunterResult,
} from "./botHunterVaultActions.js";
import { isMtProtoConfigured } from "./botHunterGramService.js";
import {
  countAvailableSubscriptionVaultKeys,
  getConfigVaultSettings,
} from "./configVaultDb.js";
import {
  MIN_TRIAL_REMAINING_BYTES,
  OUTAGE_AUTO_HUNT_COOLDOWN_MS,
  TRIAL_EXPIRING_SOON_WINDOW_MS,
  TRIAL_LOW_TRAFFIC_THRESHOLD_BYTES,
  computeTrialRemainingBytes,
  findAddedTrialResultByGroupId,
  isTrialGroupExpiring,
  isTrialVaultGroup,
} from "./botHunterHelpers.js";
import {
  extractEmbeddedSubUrlsFromHtml,
  sendHunterStartedNotice,
  sendHunterStoppedNotice,
  sendOutageAutoHuntResultNotice,
  sendTrialResultsToTelegramAdmins,
} from "./botHunterNotificationsAndProbes.js";
import {
  cancelBotHunterJob,
  clearBotHunterLogs,
  getBotHunterStatus,
  isBotHunterRunning,
  resetBotHunterTaskRuntimeForTest,
} from "./botHunterTaskState.js";
import {
  startBotHunterJob as runBotHunterJob,
  type StartBotHunterJobOpts,
} from "./botHunterJobRunner.js";

export {
  MIN_TRIAL_REMAINING_BYTES,
  OUTAGE_AUTO_HUNT_COOLDOWN_MS,
  TRIAL_EXPIRING_SOON_WINDOW_MS,
  TRIAL_LOW_TRAFFIC_THRESHOLD_BYTES,
  addHarvestedTrialToConfigVault,
  cancelBotHunterJob,
  clearBotHunterLogs,
  computeTrialRemainingBytes,
  deleteBotHunterResult,
  extractEmbeddedSubUrlsFromHtml,
  findAddedTrialResultByGroupId,
  getBotHunterStatus,
  isBotHunterRunning,
  isTrialGroupExpiring,
  isTrialVaultGroup,
  sendHunterStartedNotice,
  sendHunterStoppedNotice,
  sendOutageAutoHuntResultNotice,
  sendTrialResultsToTelegramAdmins,
};

let lastOutageAutoHuntAt = 0;
let lastLowTrafficAutoHuntAt = 0;
let lastExpiringAutoHuntAt = 0;
let lastMinLimitAutoHuntAt = 0;

function handleTaskSettled(info: {
  triggeredBy: "manual" | "auto_outage";
  outageReason: BotHunterOutageReason | null;
  cancelled?: boolean;
}) {
  // Отмена задачи пользователем не должна вешать 30-минутный cooldown на автозапуск
  if (info.cancelled) {
    if (info.outageReason === "below_fastest_limit") {
      lastMinLimitAutoHuntAt = 0;
    } else if (info.triggeredBy === "auto_outage") {
      lastOutageAutoHuntAt = 0;
    }
    return;
  }
  if (info.outageReason === "below_fastest_limit") {
    lastMinLimitAutoHuntAt = Date.now();
  } else if (info.triggeredBy === "auto_outage") {
    lastOutageAutoHuntAt = Date.now();
  }
}

export function startBotHunterJob(
  opts?: Omit<StartBotHunterJobOpts, "onTaskSettled">,
): { started: boolean; task: BotHunterTaskStatus } {
  return runBotHunterJob({
    ...opts,
    onTaskSettled: handleTaskSettled,
  });
}

/** Сброс cooldown и статуса задачи аварийного автопоиска (используется в тестах) */
export function resetOutageAutoHuntCooldownForTest(): void {
  lastOutageAutoHuntAt = 0;
  lastLowTrafficAutoHuntAt = 0;
  lastExpiringAutoHuntAt = 0;
  lastMinLimitAutoHuntAt = 0;
  resetBotHunterTaskRuntimeForTest();
}

export function resetBelowLimitAutoHuntCooldown(): void {
  lastMinLimitAutoHuntAt = 0;
}

export type OutageAutoHuntTriggerResult = {
  triggered: boolean;
  reason: "disabled" | "mtproto_not_configured" | "already_running" | "cooldown" | "started";
  task?: BotHunterTaskStatus;
};

/**
 * Аварийный автозапуск поиска триалов, если включена настройка auto_hunt_on_outage.
 * Ищет до первой рабочей подписки, проверяет её доступность и автоматически добавляет в подписки.
 * Защищён от параллельного запуска и зацикливания (cooldown 30 минут).
 */
export function triggerOutageAutoHuntIfEnabled(
  outageReason: BotHunterOutageReason,
  opts?: {
    customBots?: string[];
    cooldownMs?: number;
    skipMtprotoCheck?: boolean;
  },
): OutageAutoHuntTriggerResult {
  const settings = getBotHunterSettings();
  if (!settings.auto_hunt_on_outage) {
    return { triggered: false, reason: "disabled" };
  }
  if (!opts?.skipMtprotoCheck && !isMtProtoConfigured()) {
    console.warn(
      `[botHunter] outage auto-hunt (${outageReason}) skipped: MTProto not configured`,
    );
    return { triggered: false, reason: "mtproto_not_configured" };
  }
  if (isBotHunterRunning()) {
    console.log(
      `[botHunter] outage auto-hunt (${outageReason}) skipped: hunter job already running`,
    );
    return { triggered: false, reason: "already_running", task: getBotHunterStatus() };
  }
  const cooldownMs = opts?.cooldownMs ?? OUTAGE_AUTO_HUNT_COOLDOWN_MS;
  const now = Date.now();
  if (cooldownMs > 0 && lastOutageAutoHuntAt > 0 && now - lastOutageAutoHuntAt < cooldownMs) {
    console.log(
      `[botHunter] outage auto-hunt (${outageReason}) skipped: cooldown active`,
    );
    return { triggered: false, reason: "cooldown" };
  }

  lastOutageAutoHuntAt = now;
  console.warn(`[botHunter] triggering outage auto-hunt: reason=${outageReason}`);
  const res = startBotHunterJob({
    customBots: opts?.customBots,
    triggeredBy: "auto_outage",
    outageReason,
    autoAddToVault: true,
    stopOnFirstWorking: true,
  });
  if (!res.started) {
    return { triggered: false, reason: "already_running", task: res.task };
  }
  return { triggered: true, reason: "started", task: res.task };
}

/**
 * Автозапуск поиска триалов, когда по добавленной тестовой подписке осталось < 2 ГБ трафика.
 */
export function triggerLowTrafficTrialHuntIfNeeded(opts?: {
  groupId?: number;
  groupName?: string;
  remainingBytes?: number;
  customBots?: string[];
  cooldownMs?: number;
  skipMtprotoCheck?: boolean;
}): OutageAutoHuntTriggerResult {
  if (!opts?.skipMtprotoCheck && !isMtProtoConfigured()) {
    console.warn("[botHunter] trial low-traffic auto-hunt skipped: MTProto not configured");
    return { triggered: false, reason: "mtproto_not_configured" };
  }
  if (isBotHunterRunning()) {
    console.log("[botHunter] trial low-traffic auto-hunt skipped: hunter job already running");
    return { triggered: false, reason: "already_running", task: getBotHunterStatus() };
  }
  const cooldownMs = opts?.cooldownMs ?? OUTAGE_AUTO_HUNT_COOLDOWN_MS;
  const now = Date.now();
  if (cooldownMs > 0 && lastLowTrafficAutoHuntAt > 0 && now - lastLowTrafficAutoHuntAt < cooldownMs) {
    console.log("[botHunter] trial low-traffic auto-hunt skipped: cooldown active");
    return { triggered: false, reason: "cooldown" };
  }

  lastLowTrafficAutoHuntAt = now;
  console.warn(
    `[botHunter] triggering trial low-traffic auto-hunt: group=${opts?.groupId ?? "?"} (${opts?.groupName ?? ""}) remaining=${opts?.remainingBytes ?? "?"}`,
  );
  const res = startBotHunterJob({
    customBots: opts?.customBots,
    triggeredBy: "auto_outage",
    outageReason: "trial_low_traffic",
    autoAddToVault: true,
    stopOnFirstWorking: true,
  });
  if (!res.started) {
    return { triggered: false, reason: "already_running", task: res.task };
  }
  return { triggered: true, reason: "started", task: res.task };
}

export type BelowLimitAutoHuntTriggerResult = {
  triggered: boolean;
  reason:
    | "disabled"
    | "no_limit"
    | "enough_configs"
    | "checking_in_progress"
    | "mtproto_not_configured"
    | "already_running"
    | "cooldown"
    | "started";
  available?: number;
  target?: number;
  task?: BotHunterTaskStatus;
};

/**
 * Автозапуск поиска триалов, когда включена защита «не меньше лимита конфигов в подписках»
 * и доступных конфигов стало меньше fastest_limit. Ищет до набора >= fastest_limit с автодобавлением.
 */
export function triggerBelowLimitAutoHuntIfNeeded(opts?: {
  customBots?: string[];
  cooldownMs?: number;
  skipMtprotoCheck?: boolean;
  ignoreChecking?: boolean;
}): BelowLimitAutoHuntTriggerResult {
  const vaultSettings = getConfigVaultSettings();
  if (!vaultSettings.auto_hunt_below_fastest_limit) {
    return { triggered: false, reason: "disabled" };
  }
  const target = Math.floor(Number(vaultSettings.fastest_limit) || 0);
  if (target <= 0) {
    return { triggered: false, reason: "no_limit" };
  }
  const { available, checking } = countAvailableSubscriptionVaultKeys(vaultSettings);
  if (available >= target) {
    return { triggered: false, reason: "enough_configs", available, target };
  }
  if (!opts?.ignoreChecking && checking > 0 && available + checking >= target) {
    return { triggered: false, reason: "checking_in_progress", available, target };
  }
  if (!opts?.skipMtprotoCheck && !isMtProtoConfigured()) {
    console.warn("[botHunter] below-limit auto-hunt skipped: MTProto not configured");
    return { triggered: false, reason: "mtproto_not_configured", available, target };
  }
  if (isBotHunterRunning()) {
    return { triggered: false, reason: "already_running", available, target, task: getBotHunterStatus() };
  }
  const cooldownMs = opts?.cooldownMs ?? OUTAGE_AUTO_HUNT_COOLDOWN_MS;
  const now = Date.now();
  if (cooldownMs > 0 && lastMinLimitAutoHuntAt > 0 && now - lastMinLimitAutoHuntAt < cooldownMs) {
    return { triggered: false, reason: "cooldown", available, target };
  }

  lastMinLimitAutoHuntAt = now;
  console.warn(`[botHunter] triggering below-limit auto-hunt: available=${available} < limit=${target}`);
  const res = startBotHunterJob({
    customBots: opts?.customBots,
    triggeredBy: "auto_outage",
    outageReason: "below_fastest_limit",
    autoAddToVault: true,
    targetMinVaultConfigs: target,
  });
  if (!res.started) {
    return { triggered: false, reason: "already_running", available, target, task: res.task };
  }
  return { triggered: true, reason: "started", available, target, task: res.task };
}

export type ExpiringTrialHuntTriggerResult = {
  triggered: boolean;
  reason:
    | "already_rotated"
    | "mtproto_not_configured"
    | "already_running"
    | "cooldown"
    | "no_unused_account"
    | "started";
  accountId?: string;
  task?: BotHunterTaskStatus;
};

/**
 * Когда срок добавленного триала истекает — запрашивает новый триал у того же бота
 * с другого (ещё не использованного для этого бота) TG-аккаунта.
 */
export function triggerExpiringTrialHuntIfNeeded(opts: {
  groupId: number;
  groupName?: string | null;
  botUsername: string;
  cooldownMs?: number;
  skipMtprotoCheck?: boolean;
}): ExpiringTrialHuntTriggerResult {
  if (isVaultGroupRotated(opts.groupId)) {
    return { triggered: false, reason: "already_rotated" };
  }
  if (!opts.skipMtprotoCheck && !isMtProtoConfigured()) {
    console.warn("[botHunter] expiring trial auto-hunt skipped: MTProto not configured");
    return { triggered: false, reason: "mtproto_not_configured" };
  }
  if (isBotHunterRunning()) {
    console.log("[botHunter] expiring trial auto-hunt skipped: hunter job already running");
    return { triggered: false, reason: "already_running", task: getBotHunterStatus() };
  }
  const cooldownMs = opts.cooldownMs ?? OUTAGE_AUTO_HUNT_COOLDOWN_MS;
  const now = Date.now();
  if (cooldownMs > 0 && lastExpiringAutoHuntAt > 0 && now - lastExpiringAutoHuntAt < cooldownMs) {
    console.log("[botHunter] expiring trial auto-hunt skipped: cooldown active");
    return { triggered: false, reason: "cooldown" };
  }

  const activeAccounts = getActiveBotHunterAccounts(getBotHunterSettings());
  const nextAccount = pickNextUnusedAccountForBot(opts.botUsername, activeAccounts);
  if (!nextAccount) {
    console.log(
      `[botHunter] expiring trial @${opts.botUsername} (group #${opts.groupId}): no unused TG account left`,
    );
    markVaultGroupRotated(opts.groupId);
    return { triggered: false, reason: "no_unused_account" };
  }

  lastExpiringAutoHuntAt = now;
  markVaultGroupRotated(opts.groupId);
  console.warn(
    `[botHunter] expiring trial @${opts.botUsername} (group #${opts.groupId}): requesting renewal from another account "${nextAccount.label || nextAccount.id}"`,
  );

  const res = startBotHunterJob({
    customBots: [opts.botUsername],
    triggeredBy: "auto_outage",
    outageReason: "trial_expiring",
    autoAddToVault: true,
    stopOnFirstWorking: true,
    allowSeenBots: true,
    preferredAccountIdByBot: { [opts.botUsername.toLowerCase()]: nextAccount.id },
  });
  if (!res.started) {
    return { triggered: false, reason: "already_running", task: res.task };
  }
  return { triggered: true, reason: "started", accountId: nextAccount.id, task: res.task };
}
