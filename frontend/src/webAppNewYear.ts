/** Кэш и локальная пользовательская настройка новогодней темы Telegram Mini App. */

const NEW_YEAR_CACHE_KEY = "mn.webappNewYearTheme";
const NEW_YEAR_USER_DISABLED_KEY = "mn.webappNewYearUserDisabled";

export const NEW_YEAR_PREF_EVENT = "mn-new-year-pref-changed";

export function cacheWebAppNewYearTheme(enabled: boolean): void {
  const val = enabled ? "1" : "0";
  try {
    sessionStorage.setItem(NEW_YEAR_CACHE_KEY, val);
  } catch {
    /* private mode */
  }
  try {
    localStorage.setItem(NEW_YEAR_CACHE_KEY, val);
  } catch {
    /* private mode */
  }
}

export function cachedWebAppNewYearTheme(): boolean {
  try {
    const fromSession = sessionStorage.getItem(NEW_YEAR_CACHE_KEY);
    if (fromSession === "1") return true;
    if (fromSession === "0") return false;
  } catch {
    /* private mode */
  }
  try {
    const fromLocal = localStorage.getItem(NEW_YEAR_CACHE_KEY);
    if (fromLocal === "1") return true;
    if (fromLocal === "0") return false;
  } catch {
    /* private mode */
  }
  return false;
}

export function isUserNewYearDisabled(): boolean {
  try {
    return localStorage.getItem(NEW_YEAR_USER_DISABLED_KEY) === "1";
  } catch {
    return false;
  }
}

export function setUserNewYearDisabled(disabled: boolean): void {
  try {
    if (disabled) {
      localStorage.setItem(NEW_YEAR_USER_DISABLED_KEY, "1");
    } else {
      localStorage.removeItem(NEW_YEAR_USER_DISABLED_KEY);
    }
  } catch {
    /* private mode */
  }
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent(NEW_YEAR_PREF_EVENT, { detail: { disabled } }));
    } catch {
      /* ignore */
    }
  }
}

export function resolveNewYearThemeActive(globalEnabled: boolean | undefined): boolean {
  const enabled = globalEnabled !== undefined ? globalEnabled : cachedWebAppNewYearTheme();
  return Boolean(enabled);
}
