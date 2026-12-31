/**
 * Пошаговая авторизация Telegram-аккаунта (GramJS) для получения StringSession
 * прямо из админки: start → ввод кода → ввод 2FA-пароля (если есть) → session.
 *
 * Сессии авторизации живут в памяти процесса (Map), TTL 15 минут.
 * StringSession равносильна полному доступу к аккаунту — отдаём только
 * авторизованному админу панели, не логируем.
 */
import { randomUUID } from "node:crypto";
import { publicBrandName } from "./publicBrand.js";

export type MtprotoAuthStep =
  | "starting"
  | "awaiting_code"
  | "awaiting_password"
  | "done"
  | "failed";

type Disconnectable = { disconnect?: () => Promise<void> | void } | null;

type PendingAuth = {
  id: string;
  client: Disconnectable;
  phone: string;
  step: MtprotoAuthStep;
  isCodeViaApp: boolean | null;
  passwordHint: string | null;
  lastError: string | null;
  sessionString: string | null;
  createdAt: number;
  /** Значения, пришедшие до запроса GramJS — колбэк заберёт их из очереди */
  queuedCode: string | null;
  queuedPassword: string | null;
  codeResolve: ((code: string) => void) | null;
  passwordResolve: ((password: string) => void) | null;
};

const pending = new Map<string, PendingAuth>();
const TTL_MS = 15 * 60 * 1000;

function safeDisconnect(client: Disconnectable): void {
  try {
    const r = client?.disconnect?.();
    if (r && typeof (r as Promise<void>).catch === "function") {
      void (r as Promise<void>).catch(() => {});
    }
  } catch {
    /* ignore */
  }
}

function sweepExpired(): void {
  const now = Date.now();
  for (const [id, entry] of pending) {
    if (now - entry.createdAt > TTL_MS) {
      safeDisconnect(entry.client);
      pending.delete(id);
    }
  }
}
setInterval(sweepExpired, 60_000).unref?.();

/** Нормализация номера к формату +<country><number> — GramJS ждёт именно его.
 * Поддерживает международный формат (+7..., +374...), РФ (8XXXXXXXXXX → +7...),
 * а также армянские локальные номера (0XXXXXXXX — 9 цифр → +374XXXXXXXX,
 * и 8 цифр без кода страны 33/41/43/44/55/77/91/93/94/95/96/97/98/99 → +374...).
 */
export function normalizeMtprotoPhone(raw: string): string {
  let p = raw.trim().replace(/[\s\-()]/g, "");
  if (p.startsWith("00")) p = `+${p.slice(2)}`;
  if (!p.startsWith("+")) {
    // Российский формат 8XXX... (11 цифр) → +7XXX...
    if (p.startsWith("8") && p.length === 11 && /^\d+$/.test(p)) {
      p = `+7${p.slice(1)}`;
    } else if (p.startsWith("0") && p.length === 9 && /^0\d{8}$/.test(p)) {
      // Армянский локальный формат 0XX XXXXXX (9 цифр) → +374XXXXXXXX
      p = `+374${p.slice(1)}`;
    } else if (
      p.length === 8 &&
      /^(?:33|41|43|44|55|77|91|93|94|95|96|97|98|99)\d{6}$/.test(p)
    ) {
      // Армянский мобильный без 0 и без +374 (8 цифр) → +374XXXXXXXX
      p = `+374${p}`;
    } else {
      p = `+${p}`;
    }
  }
  return p;
}

function rpcMessage(err: unknown): string {
  const e = err as { message?: string; errorMessage?: string };
  return String(e?.errorMessage ?? e?.message ?? err ?? "неизвестная ошибка");
}

/** Ошибки, после которых GramJS может повторно запросить значение у пользователя */
const RETRYABLE_AUTH_ERRORS =
  /PHONE_CODE_INVALID|PHONE_CODE_EXPIRED|PHONE_CODE_EMPTY|PASSWORD_HASH_INVALID|PASSWORD_EMPTY/;

export async function startMtprotoSessionAuth(opts: {
  apiId: number;
  apiHash: string;
  phone: string;
}): Promise<{ ok: true; flow_id: string } | { ok: false; error: string }> {
  const { apiId, apiHash } = opts;
  const phone = normalizeMtprotoPhone(opts.phone);
  if (!Number.isInteger(apiId) || apiId <= 0) {
    return { ok: false, error: "API ID должен быть числом" };
  }
  if (!apiHash.trim()) {
    return { ok: false, error: "API Hash пустой" };
  }
  if (!phone || phone === "+") {
    return { ok: false, error: "Укажите номер телефона" };
  }

  const { TelegramClient } = await import("telegram");
  const { StringSession } = await import("telegram/sessions/index.js");

  const client = new TelegramClient(new StringSession(""), apiId, apiHash, {
    connectionRetries: 5,
    timeout: 60,
  });

  const entry: PendingAuth = {
    id: randomUUID(),
    client,
    phone: phone.trim(),
    step: "starting",
    isCodeViaApp: null,
    passwordHint: null,
    lastError: null,
    sessionString: null,
    createdAt: Date.now(),
    queuedCode: null,
    queuedPassword: null,
    codeResolve: null,
    passwordResolve: null,
  };
  pending.set(entry.id, entry);

  void client
    .start({
      phoneNumber: async () => entry.phone,
      firstAndLastNames: async () => [publicBrandName("VPN"), "User"],
      phoneCode: async (isCodeViaApp?: boolean) => {
        entry.step = "awaiting_code";
        entry.isCodeViaApp = Boolean(isCodeViaApp);
        entry.lastError = null;
        if (entry.queuedCode) {
          const code = entry.queuedCode;
          entry.queuedCode = null;
          return code;
        }
        return await new Promise<string>((resolve) => {
          entry.codeResolve = resolve;
        });
      },
      password: async (hint?: string) => {
        entry.step = "awaiting_password";
        entry.passwordHint = hint ?? null;
        entry.lastError = null;
        if (entry.queuedPassword) {
          const pw = entry.queuedPassword;
          entry.queuedPassword = null;
          return pw;
        }
        return await new Promise<string>((resolve) => {
          entry.passwordResolve = resolve;
        });
      },
      onError: async (err: Error) => {
        const msg = rpcMessage(err);
        entry.lastError = msg;
        console.error("[botHunterMtprotoAuth] auth error:", msg);
        // true = прервать флоу (фатальная ошибка); false = дать ввести значение ещё раз
        return !RETRYABLE_AUTH_ERRORS.test(msg);
      },
    })
    .then(() => {
      entry.step = "done";
      try {
        // StringSession.save() возвращает строку в рантайме, но в .d.ts типизирован как void
        entry.sessionString = String(
          (client.session.save as unknown as () => string)(),
        );
      } catch (e) {
        entry.step = "failed";
        entry.lastError = `Не удалось сохранить сессию: ${rpcMessage(e)}`;
      }
    })
    .catch((err: unknown) => {
      entry.step = "failed";
      const msg = rpcMessage(err);
      // GramJS заворачивает любую фатальную ошибку в AUTH_USER_CANCEL —
      // настоящая причина уже сохранена в lastError из onError.
      entry.lastError =
        msg === "AUTH_USER_CANCEL"
          ? entry.lastError || "Авторизация отменена"
          : msg;
    })
    .finally(async () => {
      try {
        await client.disconnect();
      } catch {
        /* ignore */
      }
    });

  return { ok: true, flow_id: entry.id };
}

export function submitMtprotoAuthCode(
  flowId: string,
  code: string,
): { ok: boolean; error?: string } {
  const entry = pending.get(flowId);
  if (!entry) return { ok: false, error: "Сессия авторизации не найдена или истекла" };
  const value = code.trim();
  if (!value) return { ok: false, error: "Код пустой" };
  if (entry.step === "awaiting_code") {
    if (entry.codeResolve) {
      const resolve = entry.codeResolve;
      entry.codeResolve = null;
      resolve(value);
    } else {
      entry.queuedCode = value;
    }
  } else if (entry.step === "done" || entry.step === "failed") {
    return { ok: false, error: "Авторизация уже завершена" };
  } else {
    entry.queuedCode = value;
  }
  return { ok: true };
}

export function submitMtprotoAuthPassword(
  flowId: string,
  password: string,
): { ok: boolean; error?: string } {
  const entry = pending.get(flowId);
  if (!entry) return { ok: false, error: "Сессия авторизации не найдена или истекла" };
  if (entry.step === "awaiting_password") {
    if (entry.passwordResolve) {
      const resolve = entry.passwordResolve;
      entry.passwordResolve = null;
      resolve(password);
    } else {
      entry.queuedPassword = password;
    }
  } else if (entry.step === "done" || entry.step === "failed") {
    return { ok: false, error: "Авторизация уже завершена" };
  } else {
    entry.queuedPassword = password;
  }
  return { ok: true };
}

export function getMtprotoAuthStatus(flowId: string):
  | {
      ok: true;
      step: MtprotoAuthStep;
      phone: string;
      is_code_via_app: boolean | null;
      password_hint: string | null;
      last_error: string | null;
      session_string: string | null;
    }
  | { ok: false; error: string } {
  const entry = pending.get(flowId);
  if (!entry) return { ok: false, error: "Сессия авторизации не найдена или истекла" };
  return {
    ok: true,
    step: entry.step,
    phone: entry.phone,
    is_code_via_app: entry.isCodeViaApp,
    password_hint: entry.passwordHint,
    last_error: entry.lastError,
    session_string: entry.step === "done" ? entry.sessionString : null,
  };
}

export async function cancelMtprotoAuth(flowId: string): Promise<{ ok: boolean }> {
  const entry = pending.get(flowId);
  if (entry) {
    pending.delete(flowId);
    safeDisconnect(entry.client);
  }
  return { ok: true };
}

/** Для тестов: сбросить все ожидающие авторизации */
export function resetMtprotoAuthSessions(): void {
  for (const entry of pending.values()) {
    safeDisconnect(entry.client);
  }
  pending.clear();
}
