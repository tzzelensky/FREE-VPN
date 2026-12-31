export interface WorkerMeta {
  name: string;
  description?: string;
  intervalMs?: number;
}

export interface WorkerStatus {
  id: string;
  name: string;
  description?: string;
  intervalMs?: number;
  status: "idle" | "running" | "error" | "stopped";
  lastRunAt: string | null;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  consecutiveFailures: number;
  runCount: number;
  successCount: number;
  failureCount: number;
  lastDurationMs: number | null;
}

class WorkerRegistry {
  private workers = new Map<string, WorkerStatus>();

  constructor() {
    this.registerPredefinedWorkers();
  }

  private registerPredefinedWorkers(): void {
    const predefined: Array<{ id: string; name: string; description: string; intervalMs: number }> = [
      {
        id: "trafficNotify",
        name: "Уведомления о трафике",
        description: "Отправка напоминаний пользователям о скором исчерпании лимита",
        intervalMs: 60_000,
      },
      {
        id: "expiryNotify",
        name: "Уведомления об окончании",
        description: "Отправка напоминаний о скором истечении подписки",
        intervalMs: 60_000,
      },
      {
        id: "dailyGiftNotify",
        name: "Ежедневный подарок",
        description: "Напоминания о доступном ежедневном подарке в боте",
        intervalMs: 60_000,
      },
      {
        id: "triggerMailings",
        name: "Триггерные рассылки",
        description: "Автоматические рассылки по событиям пользователей",
        intervalMs: 60_000,
      },
      {
        id: "scheduledMailings",
        name: "Запланированные рассылки",
        description: "Рассылки по расписанию и отложенным кампаниям",
        intervalMs: 60_000,
      },
      {
        id: "expiredSubscriptionAccess",
        name: "Отключение истёкших подписок",
        description: "Снятие истёкших клиентов с Xray/HY2 узлов",
        intervalMs: 60_000,
      },
      {
        id: "configVaultAutoCheck",
        name: "Проверка конфиг-хранилища",
        description: "Мониторинг доступности внешних VLESS/Hy2 конфигов",
        intervalMs: 60_000,
      },
      {
        id: "xrayLogsAutoClean",
        name: "Очистка логов Xray",
        description: "Почасовой size-trim и ежедневная очистка лог-файлов на удалённых серверах",
        intervalMs: 3_600_000,
      },
      {
        id: "trafficFill",
        name: "Сбор трафика и онлайн",
        description: "Опрос Xray/Hysteria2 узлов, подсчёт трафика и активных сессий",
        intervalMs: 60_000,
      },
      {
        id: "documentChecksum",
        name: "Контрольные суммы данных",
        description: "Фоновая проверка целостности локальных снимков хранилища",
        intervalMs: 60_000,
      },
      {
        id: "configVaultSync",
        name: "Автообновление подписок хранилища",
        description: "Периодическая синхронизация импортированных ссылок в конфиг-хранилище",
        intervalMs: 60_000,
      },
      {
        id: "systemAvailability",
        name: "Мониторинг доступности и алерты",
        description: "Проверка HTTPS панели, каскадного РУ-моста, VPN-узлов и отправка Telegram-алертов",
        intervalMs: 60_000,
      },
      {
        id: "paymentSessionsLifecycle",
        name: "Жизненный цикл платежей",
        description: "Откат зависших confirming, авто-архив awaiting_proof > 24 ч, напоминания по pending_admin",
        intervalMs: 300_000,
      },
      {
        id: "mtprotoAccountHealth",
        name: "Здоровье MTProto-аккаунтов",
        description: "Отслеживание FloodWait и авто-пауза мёртвых сессий BotHunter",
        intervalMs: 300_000,
      },
      {
        id: "cascadeFailover",
        name: "Авто-переключение каскада",
        description: "Проверка активного РУ-моста и переключение на резервный после 3 сбоев подряд",
        intervalMs: 60_000,
      },
    ];

    for (const w of predefined) {
      this.register(w.id, { name: w.name, description: w.description, intervalMs: w.intervalMs });
    }
  }

  public register(id: string, meta: WorkerMeta): void {
    if (!this.workers.has(id)) {
      this.workers.set(id, {
        id,
        name: meta.name,
        description: meta.description,
        intervalMs: meta.intervalMs,
        status: "idle",
        lastRunAt: null,
        lastSuccessAt: null,
        lastErrorAt: null,
        lastError: null,
        consecutiveFailures: 0,
        runCount: 0,
        successCount: 0,
        failureCount: 0,
        lastDurationMs: null,
      });
    }
  }

  public start(id: string): void {
    const w = this.workers.get(id);
    if (!w) {
      this.register(id, { name: id });
    }
    const current = this.workers.get(id)!;
    current.status = "running";
    current.lastRunAt = new Date().toISOString();
    current.runCount += 1;
  }

  public success(id: string, durationMs?: number): void {
    const w = this.workers.get(id);
    if (!w) return;
    w.status = "idle";
    w.lastSuccessAt = new Date().toISOString();
    w.successCount += 1;
    w.consecutiveFailures = 0;
    w.lastError = null;
    this.watchdogAlertedAt.delete(`${id}:stuck`);
    this.watchdogAlertedAt.delete(`${id}:failing`);
    if (typeof durationMs === "number") {
      w.lastDurationMs = durationMs;
    }
  }

  public failure(id: string, err: unknown): void {
    const w = this.workers.get(id);
    if (!w) return;
    const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    w.status = "error";
    w.lastErrorAt = new Date().toISOString();
    w.lastError = msg;
    w.failureCount += 1;
    w.consecutiveFailures += 1;
  }

  public markStopped(id: string): void {
    const w = this.workers.get(id);
    if (!w) return;
    w.status = "stopped";
  }

  public async wrapTick<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const started = Date.now();
    this.start(id);
    try {
      const res = await fn();
      this.success(id, Date.now() - started);
      return res;
    } catch (e) {
      this.failure(id, e);
      throw e;
    }
  }

  public getStatus(id: string): WorkerStatus | undefined {
    return this.workers.get(id);
  }

  public getAll(): WorkerStatus[] {
    return Array.from(this.workers.values());
  }

  public getSummary(): {
    total: number;
    healthy: number;
    failing: number;
    running: number;
    allHealthy: boolean;
  } {
    const all = this.getAll();
    const failing = all.filter((w) => w.consecutiveFailures >= 3).length;
    const running = all.filter((w) => w.status === "running").length;
    const healthy = all.length - failing;
    return {
      total: all.length,
      healthy,
      failing,
      running,
      allHealthy: failing === 0,
    };
  }

  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private watchdogAlertedAt = new Map<string, number>();

  /** Watchdog: ищет зависшие (running > stuckThresholdMs) или циклически падающие (≥ failureThreshold) воркеры. */
  public async runWatchdogCheck(opts?: {
    nowMs?: number;
    stuckThresholdMs?: number;
    failureThreshold?: number;
    alertCooldownMs?: number;
    onAlert?: (issue: { workerId: string; name: string; kind: "stuck" | "failing"; detail: string }) => Promise<void> | void;
  }): Promise<Array<{ workerId: string; name: string; kind: "stuck" | "failing"; detail: string }>> {
    const nowMs = opts?.nowMs ?? Date.now();
    const stuckThresholdMs = opts?.stuckThresholdMs ?? 15 * 60_000;
    const failureThreshold = opts?.failureThreshold ?? 3;
    const alertCooldownMs = opts?.alertCooldownMs ?? 60 * 60_000;
    const issues: Array<{ workerId: string; name: string; kind: "stuck" | "failing"; detail: string }> = [];

    for (const w of this.workers.values()) {
      let kind: "stuck" | "failing" | null = null;
      let detail = "";
      if (w.status === "running" && w.lastRunAt) {
        const startedMs = Date.parse(w.lastRunAt);
        if (Number.isFinite(startedMs) && nowMs - startedMs >= stuckThresholdMs) {
          kind = "stuck";
          detail = `висит в статусе running уже ${Math.floor((nowMs - startedMs) / 60_000)} мин`;
        }
      } else if (w.consecutiveFailures >= failureThreshold) {
        kind = "failing";
        detail = `упал ${w.consecutiveFailures} раз(а) подряд (${w.lastError ?? "без деталей"})`;
      }
      if (!kind) {
        this.watchdogAlertedAt.delete(`${w.id}:stuck`);
        this.watchdogAlertedAt.delete(`${w.id}:failing`);
        continue;
      }
      const key = `${w.id}:${kind}`;
      const prevAlert = this.watchdogAlertedAt.get(key) ?? 0;
      if (nowMs - prevAlert < alertCooldownMs) continue;
      this.watchdogAlertedAt.set(key, nowMs);
      const issue = { workerId: w.id, name: w.name, kind, detail };
      issues.push(issue);
      if (opts?.onAlert) {
        await opts.onAlert(issue);
      }
    }
    return issues;
  }

  public startWatchdogLoop(
    onAlert?: (issue: { workerId: string; name: string; kind: "stuck" | "failing"; detail: string }) => Promise<void> | void,
  ): void {
    if (this.watchdogTimer) return;
    this.watchdogTimer = setInterval(() => {
      void this.runWatchdogCheck({ onAlert }).catch(() => undefined);
    }, 5 * 60_000);
    this.watchdogTimer.unref?.();
  }

  public stopWatchdogLoop(): void {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  public reset(): void {
    this.workers.clear();
    this.watchdogAlertedAt.clear();
    this.registerPredefinedWorkers();
  }
}

export const workerRegistry = new WorkerRegistry();
