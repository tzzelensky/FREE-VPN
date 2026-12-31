import { useCallback, useSyncExternalStore } from "react";
import { translateWithDicts, type TranslationDict, type TranslationParams } from "./translate";
import { dateLocaleForLang, normalizeAppLanguage, type AppLanguage } from "./types";

const ADMIN_LANG_STORAGE_KEY = "vpn_admin_language";

let loadedEn: TranslationDict = {};
let loadedDe: TranslationDict = {};
let dictLoadingEn: Promise<void> | null = null;
let dictLoadingDe: Promise<void> | null = null;
let snapshotVersion = 0;

function readStoredAdminLanguage(): AppLanguage {
  if (typeof window === "undefined") return "ru";
  try {
    return normalizeAppLanguage(window.localStorage.getItem(ADMIN_LANG_STORAGE_KEY));
  } catch {
    return "ru";
  }
}

let currentAdminLang: AppLanguage = readStoredAdminLanguage();
const listeners = new Set<() => void>();

function notifyAdminListeners(): void {
  snapshotVersion += 1;
  for (const l of listeners) {
    try {
      l();
    } catch {
      /* ignore */
    }
  }
}

function ensureAdminDict(lang: AppLanguage): void {
  if (lang === "en" && Object.keys(loadedEn).length === 0 && !dictLoadingEn) {
    dictLoadingEn = import("./adminDictEn")
      .then((m) => {
        loadedEn = m.ADMIN_EN;
        notifyAdminListeners();
      })
      .catch(() => {
        /* ignore */
      })
      .finally(() => {
        dictLoadingEn = null;
      });
  } else if (lang === "de" && Object.keys(loadedDe).length === 0 && !dictLoadingDe) {
    dictLoadingDe = import("./adminDictDe")
      .then((m) => {
        loadedDe = m.ADMIN_DE;
        notifyAdminListeners();
      })
      .catch(() => {
        /* ignore */
      })
      .finally(() => {
        dictLoadingDe = null;
      });
  }
}

if (currentAdminLang !== "ru") {
  ensureAdminDict(currentAdminLang);
}

function subscribeAdminLang(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshotKey(): string {
  return `${currentAdminLang}:${snapshotVersion}`;
}

export function getAdminLanguage(): AppLanguage {
  return currentAdminLang;
}

export function setAdminLanguage(next: AppLanguage): void {
  const normalized = normalizeAppLanguage(next);
  ensureAdminDict(normalized);
  if (normalized === currentAdminLang) return;
  currentAdminLang = normalized;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(ADMIN_LANG_STORAGE_KEY, normalized);
    } catch {
      /* ignore */
    }
    try {
      document.documentElement.lang = normalized;
    } catch {
      /* ignore */
    }
  }
  notifyAdminListeners();
}

export function syncAdminLanguageFromPanelSettings(lang: unknown): void {
  if (lang === undefined || lang === null || lang === "") return;
  setAdminLanguage(normalizeAppLanguage(lang));
}

export function adminT(ruText: string, params?: TranslationParams, langOverride?: AppLanguage): string {
  const lang = langOverride ?? currentAdminLang;
  return translateWithDicts(lang, ruText, loadedEn, loadedDe, params);
}

export function useAdminI18n() {
  const snap = useSyncExternalStore(subscribeAdminLang, getSnapshotKey, () => "ru:0");
  const lang = (snap.split(":")[0] || "ru") as AppLanguage;
  const t = useCallback(
    (ruText: string, params?: TranslationParams) => translateWithDicts(lang, ruText, loadedEn, loadedDe, params),
    [snap, lang],
  );
  return {
    lang,
    setLang: setAdminLanguage,
    t,
    dateLocale: dateLocaleForLang(lang),
  };
}
