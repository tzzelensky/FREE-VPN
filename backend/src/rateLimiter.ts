import type { Request, Response, NextFunction } from "express";
import { getRequestClientIp } from "./deviceLimitSubscription.js";

export interface RateLimiterOptions {
  /** Длительность скользящего окна в миллисекундах. */
  windowMs: number;
  /** Максимальное число запросов за окно. */
  max: number;
  /** Сообщение об ошибке при превышении лимита. */
  message?: string;
  /** HTTP статус (по умолчанию 429). */
  statusCode?: number;
  /** Пользовательский генератор ключа (по умолчанию IP клиента). */
  keyGenerator?: (req: Request) => string;
  /** Функция пропуска (например, для локальных тестов). */
  skip?: (req: Request) => boolean;
  /** Кастомный обработчик при превышении лимита. */
  handler?: (req: Request, res: Response, next: NextFunction) => void;
}

export interface RateLimiterInstance {
  (req: Request, res: Response, next: NextFunction): void;
  reset: () => void;
  getHits: (key: string) => number;
}

const allLimiterInstances: RateLimiterInstance[] = [];

/** Сброс всех ин-мемори счётчиков (для тестов). */
export function resetAllRateLimiters(): void {
  for (const limiter of allLimiterInstances) {
    limiter.reset();
  }
}

/**
 * Лёгкий in-memory Rate Limiter на скользящем окне без внешних зависимостей.
 */
export function createRateLimiter(options: RateLimiterOptions): RateLimiterInstance {
  const {
    windowMs,
    max,
    message = "Слишком много запросов. Пожалуйста, повторите позже.",
    statusCode = 429,
    keyGenerator = (req) => getRequestClientIp(req) || "unknown",
    skip,
    handler,
  } = options;

  const maxKeys = Math.max(1_000, Number(process.env.RATE_LIMIT_MAX_KEYS) || 50_000);
  let hitsByKey = new Map<string, number[]>();

  // Периодическая очистка устаревших ключей (unref, чтобы не держать event loop)
  const cleanupInterval = setInterval(() => {
    const now = Date.now();
    const cutoff = now - windowMs;
    for (const [key, timestamps] of hitsByKey.entries()) {
      const active = timestamps.filter((t) => t > cutoff);
      if (active.length === 0) {
        hitsByKey.delete(key);
      } else {
        hitsByKey.set(key, active);
      }
    }
  }, Math.max(10_000, windowMs));
  if (typeof cleanupInterval.unref === "function") {
    cleanupInterval.unref();
  }

  const limiter: RateLimiterInstance = Object.assign(
    (req: Request, res: Response, next: NextFunction) => {
      if (skip && skip(req)) {
        return next();
      }

      const key = keyGenerator(req);
      const now = Date.now();
      const cutoff = now - windowMs;

      const currentTimestamps = (hitsByKey.get(key) ?? []).filter((t) => t > cutoff);
      const currentHits = currentTimestamps.length;

      if (currentHits >= max) {
        const oldest = currentTimestamps[0] ?? now;
        const resetTimeMs = oldest + windowMs;
        const retryAfterSec = Math.max(1, Math.ceil((resetTimeMs - now) / 1000));

        res.setHeader("Retry-After", String(retryAfterSec));
        res.setHeader("X-RateLimit-Limit", String(max));
        res.setHeader("X-RateLimit-Remaining", "0");
        res.setHeader("X-RateLimit-Reset", String(Math.ceil(resetTimeMs / 1000)));

        if (handler) {
          return handler(req, res, next);
        }

        res.status(statusCode).json({
          ok: false,
          error: "too_many_requests",
          message,
          retry_after_seconds: retryAfterSec,
        });
        return;
      }

      currentTimestamps.push(now);
      if (hitsByKey.has(key)) {
        hitsByKey.delete(key);
      } else if (hitsByKey.size >= maxKeys) {
        const oldestKey = hitsByKey.keys().next().value;
        if (oldestKey !== undefined) hitsByKey.delete(oldestKey);
      }
      hitsByKey.set(key, currentTimestamps);

      const remaining = Math.max(0, max - currentTimestamps.length);
      res.setHeader("X-RateLimit-Limit", String(max));
      res.setHeader("X-RateLimit-Remaining", String(remaining));

      next();
    },
    {
      reset: () => {
        hitsByKey.clear();
      },
      getHits: (key: string): number => {
        const now = Date.now();
        const cutoff = now - windowMs;
        const active = (hitsByKey.get(key) ?? []).filter((t) => t > cutoff);
        return active.length;
      },
    },
  );

  allLimiterInstances.push(limiter);
  return limiter;
}
