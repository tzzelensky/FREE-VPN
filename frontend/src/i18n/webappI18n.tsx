import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { translateWithDicts, type TranslationDict, type TranslationParams } from "./translate";
import { dateLocaleForLang, normalizeAppLanguage, type AppLanguage } from "./types";

const WEBAPP_LANG_STORAGE_KEY = "vpn_webapp_language";

let loadedEn: TranslationDict = {};
let loadedDe: TranslationDict = {};
let dictLoadingEn: Promise<void> | null = null;
let dictLoadingDe: Promise<void> | null = null;
const dictListeners = new Set<() => void>();

function notifyDictListeners(): void {
  for (const l of dictListeners) {
    try {
      l();
    } catch {
      /* ignore */
    }
  }
}

function ensureWebAppDict(lang: AppLanguage): void {
  if (lang === "en" && Object.keys(loadedEn).length === 0 && !dictLoadingEn) {
    dictLoadingEn = import("./webappDictEn")
      .then((m) => {
        loadedEn = m.WEBAPP_EN_DICT;
        notifyDictListeners();
      })
      .catch(() => {
        /* ignore */
      })
      .finally(() => {
        dictLoadingEn = null;
      });
  } else if (lang === "de" && Object.keys(loadedDe).length === 0 && !dictLoadingDe) {
    dictLoadingDe = import("./webappDictDe")
      .then((m) => {
        loadedDe = m.WEBAPP_DE_DICT;
        notifyDictListeners();
      })
      .catch(() => {
        /* ignore */
      })
      .finally(() => {
        dictLoadingDe = null;
      });
  }
}

export function cachedWebAppLanguage(): AppLanguage {
  if (typeof window === "undefined") return "ru";
  try {
    return normalizeAppLanguage(window.localStorage.getItem(WEBAPP_LANG_STORAGE_KEY));
  } catch {
    return "ru";
  }
}

export function cacheWebAppLanguage(lang: AppLanguage): void {
  const normalized = normalizeAppLanguage(lang);
  ensureWebAppDict(normalized);
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(WEBAPP_LANG_STORAGE_KEY, normalized);
  } catch {
    /* ignore */
  }
}

type WebAppI18nContextValue = {
  lang: AppLanguage;
  t: (ruText: string, params?: TranslationParams) => string;
  dateLocale: string;
};

const WebAppI18nContext = createContext<WebAppI18nContextValue | null>(null);

export function WebAppI18nProvider({
  lang,
  children,
}: {
  lang: AppLanguage;
  children: ReactNode;
}) {
  const normalized = normalizeAppLanguage(lang);
  const [dictRev, setDictRev] = useState(0);

  useEffect(() => {
    const onDict = () => setDictRev((v) => v + 1);
    dictListeners.add(onDict);
    ensureWebAppDict(normalized);
    return () => {
      dictListeners.delete(onDict);
    };
  }, [normalized]);

  const value = useMemo<WebAppI18nContextValue>(
    () => ({
      lang: normalized,
      t: (ruText: string, params?: TranslationParams) =>
        translateWithDicts(normalized, ruText, loadedEn, loadedDe, params),
      dateLocale: dateLocaleForLang(normalized),
    }),
    [normalized, dictRev],
  );

  return <WebAppI18nContext.Provider value={value}>{children}</WebAppI18nContext.Provider>;
}

export function webappT(ruText: string, params?: TranslationParams, langOverride?: AppLanguage): string {
  const lang = langOverride ?? cachedWebAppLanguage();
  ensureWebAppDict(lang);
  return translateWithDicts(lang, ruText, loadedEn, loadedDe, params);
}

export function useWebAppI18n(): WebAppI18nContextValue {
  const ctx = useContext(WebAppI18nContext);
  const fallbackLang = cachedWebAppLanguage();
  ensureWebAppDict(fallbackLang);
  const fallbackT = useCallback(
    (ruText: string, params?: TranslationParams) =>
      translateWithDicts(fallbackLang, ruText, loadedEn, loadedDe, params),
    [fallbackLang],
  );
  if (ctx) return ctx;
  return {
    lang: fallbackLang,
    t: fallbackT,
    dateLocale: dateLocaleForLang(fallbackLang),
  };
}
