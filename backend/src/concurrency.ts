export interface ConcurrencyLimiter {
  <T>(fn: () => Promise<T>): Promise<T>;
  activeCount: number;
  pendingCount: number;
}

/**
 * Ограничитель параллелизма (аналог p-limit без внешних зависимостей).
 * Позволяет параллельно выполнять не более concurrency асинхронных операций.
 */
export function createConcurrencyLimiter(concurrency: number): ConcurrencyLimiter {
  const limit = Math.max(1, Math.floor(concurrency));
  let active = 0;
  const queue: Array<() => void> = [];

  const next = () => {
    active--;
    if (queue.length > 0) {
      active++;
      const run = queue.shift()!;
      run();
    }
  };

  const limiter = async function <T>(fn: () => Promise<T>): Promise<T> {
    if (active >= limit) {
      await new Promise<void>((resolve) => queue.push(resolve));
    } else {
      active++;
    }
    try {
      return await fn();
    } finally {
      next();
    }
  };

  Object.defineProperty(limiter, "activeCount", {
    get: () => active,
  });

  Object.defineProperty(limiter, "pendingCount", {
    get: () => queue.length,
  });

  return limiter as ConcurrencyLimiter;
}
