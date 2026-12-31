import type {
  BotHunterRecentEvent,
  BotHunterSearchLogEntry,
  BotHunterTaskStatus,
  TrialBotHarvestedResult,
} from "./botHunterTypes.js";
import {
  appendBotHunterSearchLogs,
  clearBotHunterSearchLogs,
  registerInFlightLogsProvider,
  registerInFlightResultsProvider,
} from "./botHunterStore.js";
import { registerBotHunterInFlightVaultBridge } from "./botHunterVaultActions.js";

let currentTask: BotHunterTaskStatus = {
  id: "idle",
  state: "idle",
  progress_message: "Поиск не запущен",
  started_at: null,
  finished_at: null,
  results: [],
};

let activeTaskLogs: BotHunterSearchLogEntry[] = [];
let activeRecentEvents: BotHunterRecentEvent[] = [];
let activeHarvested: TrialBotHarvestedResult[] | null = null;
let cancelWaitersNotifier: (() => void) | null = null;
let cancelRequested = false;
let currentAbortController: AbortController | null = null;

registerInFlightResultsProvider(() => currentTask.results || []);
registerInFlightLogsProvider(() => activeTaskLogs);

registerBotHunterInFlightVaultBridge({
  getTaskResults: () => currentTask.results || [],
  markAdded: (resultId, groupId) => {
    const inTask = currentTask.results.find((r) => r.id === resultId);
    if (inTask) {
      inTask.added_to_vault = true;
      inTask.vault_group_id = groupId;
      currentTask.results = [...currentTask.results];
    }
    if (activeHarvested) {
      const inHarvested = activeHarvested.find((r) => r.id === resultId);
      if (inHarvested) {
        inHarvested.added_to_vault = true;
        inHarvested.vault_group_id = groupId;
      }
    }
  },
  removeResult: (resultId) => {
    currentTask.results = currentTask.results.filter((r) => r.id !== resultId);
    if (activeHarvested) {
      const idx = activeHarvested.findIndex((r) => r.id === resultId);
      if (idx !== -1) {
        activeHarvested.splice(idx, 1);
      }
    }
  },
});

export function getBotHunterStatus(): BotHunterTaskStatus {
  return currentTask;
}

export function setBotHunterStatus(next: BotHunterTaskStatus): void {
  currentTask = next;
}

export function isBotHunterRunning(): boolean {
  return currentTask.state === "searching" || currentTask.state === "testing";
}

export function clearBotHunterLogs(): void {
  activeTaskLogs = [];
  activeRecentEvents = [];
  currentTask.recent_events = [];
  clearBotHunterSearchLogs();
}

export function isBotHunterCancelRequested(): boolean {
  return cancelRequested;
}

export function getBotHunterAbortSignal(): AbortSignal | undefined {
  return currentAbortController?.signal;
}

export function initBotHunterTaskRuntime(initialTask: BotHunterTaskStatus): AbortController {
  activeTaskLogs = [];
  activeRecentEvents = [];
  cancelRequested = false;
  currentAbortController = new AbortController();
  currentTask = initialTask;
  return currentAbortController;
}

export function setActiveHarvestedResults(list: TrialBotHarvestedResult[] | null): void {
  activeHarvested = list;
}

export function setCancelWaitersNotifier(fn: (() => void) | null): void {
  cancelWaitersNotifier = fn;
}

export function upsertActiveTaskLog(entry: BotHunterSearchLogEntry, persist = false): void {
  const idx = activeTaskLogs.findIndex((l) => l.id === entry.id);
  if (idx >= 0) {
    activeTaskLogs[idx] = entry;
  } else {
    activeTaskLogs.unshift(entry);
    if (activeTaskLogs.length > 250) activeTaskLogs.length = 250;
  }
  if (persist) {
    appendBotHunterSearchLogs([entry]);
  }
}

export function pushActiveRecentEvent(ev: BotHunterRecentEvent): void {
  activeRecentEvents.unshift(ev);
  if (activeRecentEvents.length > 8) activeRecentEvents.length = 8;
  currentTask.recent_events = [...activeRecentEvents];
}

export function flushAndClearActiveTaskLogs(): void {
  if (activeTaskLogs.length > 0) {
    appendBotHunterSearchLogs(activeTaskLogs);
    activeTaskLogs = [];
  }
  activeHarvested = null;
  cancelWaitersNotifier = null;
  currentAbortController = null;
}

/** Запрос на остановку фонового поиска (панель или Telegram-бот) */
export function cancelBotHunterJob(): { cancelled: boolean; task: BotHunterTaskStatus } {
  if (isBotHunterRunning()) {
    cancelRequested = true;
    currentTask.progress_message = "Останавливаем поиск...";
    if (currentAbortController && !currentAbortController.signal.aborted) {
      try {
        currentAbortController.abort();
      } catch {
        /* ignore */
      }
    }
    if (cancelWaitersNotifier) {
      try {
        cancelWaitersNotifier();
      } catch {
        /* ignore */
      }
    }
  }
  return { cancelled: cancelRequested, task: currentTask };
}

export function resetBotHunterTaskRuntimeForTest(): void {
  cancelRequested = false;
  if (currentAbortController && !currentAbortController.signal.aborted) {
    try {
      currentAbortController.abort();
    } catch {
      /* ignore */
    }
  }
  currentAbortController = null;
  activeTaskLogs = [];
  activeRecentEvents = [];
  activeHarvested = null;
  cancelWaitersNotifier = null;
  currentTask = {
    id: "idle",
    state: "idle",
    progress_message: "Поиск не запущен",
    active_checks: [],
    recent_events: [],
    started_at: null,
    finished_at: null,
    results: [],
  };
}
