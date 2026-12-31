interface CacheEntry<T> {
  data: T;
  timestamp: number;
  promise?: Promise<T>;
}

const cacheStore = new Map<string, CacheEntry<unknown>>();

/**
 * Получить данные из кэша (если есть и не старше maxAgeMs).
 */
export function getCached<T>(key: string, maxAgeMs = 60_000): T | undefined {
  const entry = cacheStore.get(key) as CacheEntry<T> | undefined;
  if (!entry) return undefined;
  if (Date.now() - entry.timestamp > maxAgeMs) {
    return undefined;
  }
  return entry.data;
}

/**
 * Записать данные в кэш.
 */
export function setCached<T>(key: string, data: T): void {
  cacheStore.set(key, {
    data,
    timestamp: Date.now(),
  });
}

/**
 * Очистить кэш (по префиксу или полностью).
 */
export function invalidateCache(prefix?: string): void {
  if (!prefix) {
    cacheStore.clear();
    return;
  }
  for (const k of cacheStore.keys()) {
    if (k.startsWith(prefix)) {
      cacheStore.delete(k);
    }
  }
}

/**
 * Выполнить запрос с поддержкой Stale-While-Revalidate:
 * Если есть кэш, возвращает его мгновенно, а свежие данные подтягивает в фоне.
 */
export async function fetchWithCache<T>(
  key: string,
  fetcher: () => Promise<T>,
  options: {
    ttlMs?: number;
    onBackgroundUpdate?: (data: T) => void;
  } = {},
): Promise<T> {
  const ttlMs = options.ttlMs ?? 30_000;
  const existing = cacheStore.get(key) as CacheEntry<T> | undefined;
  const now = Date.now();

  if (existing) {
    const isStale = now - existing.timestamp > ttlMs;
    if (!isStale) {
      return existing.data;
    }

    // Если данные устарели, но есть — возвращаем их, а запрос запускаем в фоне
    if (!existing.promise) {
      existing.promise = fetcher()
        .then((fresh) => {
          existing.data = fresh;
          existing.timestamp = Date.now();
          existing.promise = undefined;
          options.onBackgroundUpdate?.(fresh);
          return fresh;
        })
        .catch(() => {
          existing.promise = undefined;
          return existing.data;
        });
    }
    return existing.data;
  }

  // Первый запрос (в кэше ничего нет)
  const fresh = await fetcher();
  setCached(key, fresh);
  return fresh;
}
