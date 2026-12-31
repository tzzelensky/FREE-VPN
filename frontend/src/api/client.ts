export const jsonHeaders = { "Content-Type": "application/json" };
export const SYNC_STATS_FETCH_TIMEOUT_MS = 45_000;

export const UNAUTHORIZED_EVENT = "vpn:unauthorized";

function notifyIfUnauthorized(res: Response, bodyText: string): void {
  if (res.status !== 401 || typeof window === "undefined") return;
  try {
    const parsed = JSON.parse(bodyText) as { error?: unknown };
    if (parsed && typeof parsed === "object" && parsed.error === "unauthorized") {
      window.dispatchEvent(new CustomEvent(UNAUTHORIZED_EVENT));
    }
  } catch {
    /* non-JSON 401 — не сбрасываем сессию без подтверждения requireAuth */
  }
}

export async function handle<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const text = await res.text();
    notifyIfUnauthorized(res, text);
    let msg = text;
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object") {
        if (typeof (parsed as { error?: unknown }).error === "string") {
          msg = (parsed as { error: string }).error;
        } else if (typeof (parsed as { message?: unknown }).message === "string") {
          msg = (parsed as { message: string }).message;
        }
      }
    } catch {
      /* not json */
    }
    throw new Error(msg || res.statusText || `Ошибка HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export function parseApiError(text: string): string {
  let msg = text;
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object" && typeof (parsed as { error?: unknown }).error === "string") {
      msg = (parsed as { error: string }).error;
    }
  } catch {
    /* not json */
  }
  return msg;
}

export async function handleVault<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const text = await res.text();
    notifyIfUnauthorized(res, text);
    throw new Error(parseApiError(text) || res.statusText || `Ошибка HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export async function handleProxies<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const text = await res.text();
    notifyIfUnauthorized(res, text);
    throw new Error(parseApiError(text) || res.statusText || `Ошибка HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}
