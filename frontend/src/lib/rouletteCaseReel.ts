/** Геометрия горизонтальной ленты (CS case opening). */

export const CASE_ITEM_WIDTH = 96;
export const CASE_ITEM_GAP = 10;
export const CASE_STRIDE = CASE_ITEM_WIDTH + CASE_ITEM_GAP;
/** Повторов ленты достаточно для длинного спина + запас даже при малом числе призов. */
const CASE_REPEATS = 32;
/** В каком цикле держим ленту в покое (ближе к началу, чтобы впереди был полный запас). */
const CASE_IDLE_CYCLE = 4;
/** Максимальное смещение от центра карточки при остановке (в долях ширины). */
const CASE_MAX_JITTER = 0.14;
/** Минимальное число карточек справа от финишного слота, чтобы край ленты не обнажался. */
const CASE_RIGHT_RESERVE_SLOTS = 4;

/** Количество повторов набора призов в ленте — гарантирует запас карточек даже при prizeCount === 1. */
export function caseStripRepeats(prizeCount: number): number {
  const n = Math.max(1, prizeCount);
  return Math.max(CASE_REPEATS, Math.ceil(44 / n));
}

function caseCycleWidth(prizeCount: number): number {
  return Math.max(1, prizeCount) * CASE_STRIDE;
}

function caseOffsetForSlot(slot: number, viewportWidth: number, jitter = 0): number {
  const center = viewportWidth / 2;
  const itemCenter = slot * CASE_STRIDE + CASE_ITEM_WIDTH / 2;
  const jitterPx = Math.max(-CASE_MAX_JITTER, Math.min(CASE_MAX_JITTER, jitter)) * CASE_ITEM_WIDTH;
  return center - itemCenter - jitterPx;
}

/** Индекс слота в ленте, который сейчас находится под центральным указателем. */
export function caseSlotAtOffset(offset: number, viewportWidth: number): number {
  const center = viewportWidth / 2;
  return Math.round((center - offset - CASE_ITEM_WIDTH / 2) / CASE_STRIDE);
}

export function caseIdleOffset(prizeCount: number, viewportWidth: number, prizeIndex = 0): number {
  const n = Math.max(1, prizeCount);
  const idx = ((prizeIndex % n) + n) % n;
  const slot = CASE_IDLE_CYCLE * n + idx;
  return caseOffsetForSlot(slot, viewportWidth, 0);
}

/**
 * Сдвигает offset в «домашний» диапазон около idle-цикла без визуального скачка
 * (разница кратна ширине одного цикла призов).
 */
export function wrapCaseOffsetToIdle(offset: number, prizeCount: number, viewportWidth: number): number {
  const cycleW = caseCycleWidth(prizeCount);
  if (cycleW <= 0) return offset;
  const idle = caseIdleOffset(prizeCount, viewportWidth, 0);
  let next = offset;
  // Прокрутка влево уменьшает offset — возвращаем на цикл вверх
  while (next < idle - cycleW) next += cycleW;
  while (next > idle + cycleW * 0.5) next -= cycleW;
  return next;
}

/**
 * Цель спина: ближайший слот нужного приза минимум на `minCycles` циклов (и >= 24 карточек)
 * впереди текущей позиции, чтобы скорость и ритм прокрутки всегда были стабильными.
 */
export function caseSpinTargetOffset(
  currentOffset: number,
  prizeIndex: number,
  prizeCount: number,
  viewportWidth: number,
  minCycles = 4,
  jitter = 0,
): number {
  const n = Math.max(1, prizeCount);
  const idx = ((prizeIndex % n) + n) % n;
  const cycleW = caseCycleWidth(n);
  const minTravel = Math.max(cycleW * Math.max(3, minCycles), CASE_STRIDE * 24);
  const jitterClamped = Math.max(-CASE_MAX_JITTER, Math.min(CASE_MAX_JITTER, jitter));
  const C = viewportWidth / 2 - CASE_ITEM_WIDTH / 2 - jitterClamped * CASE_ITEM_WIDTH;
  // offset(slot) = C - slot * STRIDE  =>  slot = (C - offset) / STRIDE
  const minSlot = Math.ceil((C - currentOffset + minTravel) / CASE_STRIDE);
  let slot = Math.ceil((minSlot - idx) / n) * n + idx;
  if (slot < minSlot) slot += n;
  // Не выходим за безопасный предел ленты (оставляем >= CASE_RIGHT_RESERVE_SLOTS карточек справа)
  const totalSlots = caseStripRepeats(n) * n;
  const maxSlot = Math.floor((totalSlots - CASE_RIGHT_RESERVE_SLOTS - 1 - idx) / n) * n + idx;
  if (slot > maxSlot) {
    slot = Math.min(maxSlot, (CASE_IDLE_CYCLE + Math.max(3, minCycles)) * n + idx);
  }
  return caseOffsetForSlot(slot, viewportWidth, jitterClamped);
}
