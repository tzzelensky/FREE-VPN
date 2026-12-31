import { listUsers, updateUserRow, userHasActiveSubscription, type UserRow } from "./db.js";
import { getPanelSettings } from "./panelSettings.js";
import { localYmdInTz, projectTimezone } from "./projectTime.js";
import {
  getUserTrafficFillState,
  setUserTrafficFillState,
  type UserTrafficFillState,
} from "./trafficFillStore.js";

export const BYTES_PER_GB = 1073741824;
export const MAX_DAILY_TRAFFIC_BYTES = Math.floor(2.5 * BYTES_PER_GB); // 2,684,354,560 B = 2.5 GB (дефолт)
export const MIN_DAILY_TARGET_BYTES = Math.floor(0.3 * BYTES_PER_GB); // 0.3 GB

/** Случайный суточный лимит: до maxDailyGb (по умолчанию 2.5 ГБ). */
export function pickDailyTargetBytes(
  maxDailyGbOrRandomFn?: number | (() => number),
  maybeRandomFn?: () => number,
): number {
  let maxDailyGb = 2.5;
  let randomFn = Math.random;
  if (typeof maxDailyGbOrRandomFn === "function") {
    randomFn = maxDailyGbOrRandomFn;
  } else if (typeof maxDailyGbOrRandomFn === "number" && maxDailyGbOrRandomFn > 0) {
    maxDailyGb = maxDailyGbOrRandomFn;
    if (typeof maybeRandomFn === "function") {
      randomFn = maybeRandomFn;
    }
  }

  const maxBytes = Math.max(1048576, Math.floor(maxDailyGb * BYTES_PER_GB));
  const minBytes = Math.min(maxBytes, Math.max(1048576, Math.floor(Math.min(0.3, maxDailyGb * 0.15) * BYTES_PER_GB)));

  const r = randomFn();
  if (r < 0.2 || maxBytes <= minBytes) {
    return maxBytes;
  }
  const minMb = Math.floor(minBytes / 1048576);
  const maxMb = Math.floor((maxBytes * 0.98) / 1048576);
  if (maxMb <= minMb) return maxBytes;
  const chosenMb = minMb + Math.floor(randomFn() * (maxMb - minMb + 1));
  return Math.min(maxBytes, chosenMb * 1048576);
}

/** Подходит ли пользователь под эмуляцию: активная подписка (вне зависимости от наличия серверов), лимит ГБ ещё не исчерпан. */
export function shouldFillTrafficForUser(u: UserRow): boolean {
  if (!userHasActiveSubscription(u)) return false;
  if (u.total_gb > 0) {
    const limitBytes = Math.floor(Number(u.total_gb) * BYTES_PER_GB);
    const usedBytes = Math.max(0, Math.floor(Number(u.traffic_up) || 0)) + Math.max(0, Math.floor(Number(u.traffic_down) || 0));
    if (usedBytes >= limitBytes) return false;
  }
  return true;
}

export type TrafficFillIterationResult = {
  processed: number;
  addedCount: number;
  totalAddedBytes: number;
};

/**
 * Один шаг начисления трафика:
 * @param nowMs Текущее время (мс)
 * @param opts.force Игнорировать минимальную паузу между порциями (для тестов/ручного вызова)
 * @param opts.randomFn Генератор случайных чисел [0, 1)
 */
export function runTrafficFillIteration(
  nowMs = Date.now(),
  opts?: { force?: boolean; randomFn?: () => number },
): TrafficFillIterationResult {
  const settings = getPanelSettings();
  if (settings.security.trafficFillEnabled !== true) {
    return { processed: 0, addedCount: 0, totalAddedBytes: 0 };
  }

  const randomFn = opts?.randomFn ?? Math.random;
  const force = opts?.force === true;
  const tz = projectTimezone();
  const todayYmd = localYmdInTz(nowMs, tz);
  const maxDailyGb = Math.max(0.1, Number(settings.security.trafficFillDailyGb) || 2.5);

  const users = listUsers();
  let processed = 0;
  let addedCount = 0;
  let totalAddedBytes = 0;

  for (const user of users) {
    if (!shouldFillTrafficForUser(user)) continue;
    processed++;

    const existingState = getUserTrafficFillState(user.id);
    let state: UserTrafficFillState;

    if (!existingState || existingState.day !== todayYmd) {
      // Новый день: сбрасываем счётчик и выбираем новый суточный таргет
      state = {
        day: todayYmd,
        target_bytes: pickDailyTargetBytes(maxDailyGb, randomFn),
        added_bytes: 0,
        last_added_at: 0,
      };
    } else {
      state = { ...existingState };
    }

    // Если суточный таргет уже набран — пропускаем
    if (state.added_bytes >= state.target_bytes) {
      setUserTrafficFillState(user.id, state);
      continue;
    }

    // Проверяем минимальную паузу между добавлениями (по умолчанию 35-90 минут)
    if (!force && state.last_added_at > 0) {
      const minIntervalMs = (35 + Math.floor(randomFn() * 55)) * 60_000;
      if (nowMs - state.last_added_at < minIntervalMs) {
        continue;
      }
    }

    const remainingForToday = state.target_bytes - state.added_bytes;
    if (remainingForToday <= 0) continue;

    // Порция от 30 МБ до 250 МБ (но не больше остатка на сегодня)
    const baseChunk = Math.floor((0.08 + randomFn() * 0.18) * state.target_bytes) + 25 * 1048576;
    let chunkBytes = Math.min(remainingForToday, baseChunk);
    if (remainingForToday <= 100 * 1048576) {
      chunkBytes = remainingForToday;
    }

    // Ограничение по общему лимиту подписки пользователя (total_gb)
    if (user.total_gb > 0) {
      const planLimitBytes = Math.floor(Number(user.total_gb) * BYTES_PER_GB);
      const currentUsed = Math.max(0, Math.floor(Number(user.traffic_up) || 0)) + Math.max(0, Math.floor(Number(user.traffic_down) || 0));
      const planRemaining = Math.max(0, planLimitBytes - currentUsed);
      chunkBytes = Math.min(chunkBytes, planRemaining);
    }

    if (chunkBytes <= 0) continue;

    // Разделение на входящий (85-92%) и исходящий (8-15%) трафик
    const upRatio = 0.08 + randomFn() * 0.07;
    const chunkUp = Math.max(1, Math.round(chunkBytes * upRatio));
    const chunkDown = Math.max(1, chunkBytes - chunkUp);
    const actualAdded = chunkUp + chunkDown;

    const prevUp = Math.max(0, Math.floor(Number(user.traffic_up) || 0));
    const prevDown = Math.max(0, Math.floor(Number(user.traffic_down) || 0));

    updateUserRow(user.id, {
      traffic_up: prevUp + chunkUp,
      traffic_down: prevDown + chunkDown,
    });

    state.added_bytes += actualAdded;
    state.last_added_at = nowMs;
    setUserTrafficFillState(user.id, state);

    addedCount++;
    totalAddedBytes += actualAdded;
  }

  return { processed, addedCount, totalAddedBytes };
}

let fillLoopTimer: ReturnType<typeof setInterval> | null = null;

import { workerRegistry } from "./workerRegistry.js";

export function startTrafficFillLoop(intervalMs = 10 * 60_000): void {
  if (fillLoopTimer) return;
  fillLoopTimer = setInterval(() => {
    void workerRegistry
      .wrapTick("trafficFill", async () => {
        runTrafficFillIteration();
      })
      .catch((err) => {
        console.error("[traffic-fill] loop error:", err instanceof Error ? err.message : err);
      });
  }, intervalMs);
}

export function stopTrafficFillLoop(): void {
  if (fillLoopTimer) {
    clearInterval(fillLoopTimer);
    fillLoopTimer = null;
  }
}
