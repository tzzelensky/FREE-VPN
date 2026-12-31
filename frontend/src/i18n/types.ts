export type AppLanguage = "ru" | "en" | "de";

export const SUPPORTED_LANGUAGES: readonly AppLanguage[] = ["ru", "en", "de"] as const;

export const LANGUAGE_OPTIONS: ReadonlyArray<{
  id: AppLanguage;
  nativeLabel: string;
  flag: string;
}> = [
  { id: "ru", nativeLabel: "Русский", flag: "🇷🇺" },
  { id: "en", nativeLabel: "English", flag: "🇬🇧" },
  { id: "de", nativeLabel: "Deutsch", flag: "🇩🇪" },
];

export function normalizeAppLanguage(value: unknown): AppLanguage {
  const s = String(value ?? "").trim().toLowerCase();
  if (s === "en" || s === "de" || s === "ru") return s;
  return "ru";
}

export function dateLocaleForLang(lang: AppLanguage): string {
  if (lang === "en") return "en-US";
  if (lang === "de") return "de-DE";
  return "ru-RU";
}
